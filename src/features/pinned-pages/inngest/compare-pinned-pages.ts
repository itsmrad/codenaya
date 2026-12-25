import type { FunctionArgs } from "convex/server";
import ky from "ky";
import { NonRetriableError } from "inngest";

import { readCheckInput } from "@/features/conversations/inngest/tools/check-build";
import type { PageOutcome } from "@/features/sandbox-preview/server/open-app";
import { inngest } from "@/inngest/client";
import { convex } from "@/lib/convex-client";
import { errorLabel } from "@/lib/convex-error";
import { uploadBlob } from "@/lib/upload-blob";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { COMPARISON_FAILED } from "../pinned-pages";
import { looksDifferent } from "../server/compare-pictures";
import { UPLOAD_MS, takePictures } from "../server/take-pictures";

/** Ends it with nothing compared. Without a note there is nothing left to say, such as after every page was unpinned. */
const giveUp = (internalKey: string, messageId: Id<"messages">, note?: string) =>
  convex.mutation(api.pinnedPages.finishComparison, { internalKey, messageId, note, pages: [] });

type ComparedPage = FunctionArgs<typeof api.pinnedPages.finishComparison>["pages"][number];

/** The page now against its picture. A page that no longer opens is not "changed": we can't tell why. */
const comparePage = async (
  internalKey: string,
  { pinId, pictureId: pinnedId, pictureUrl }: { pinId: Id<"pinnedPages">; pictureId: Id<"_storage">; pictureUrl: string | null },
  outcome: PageOutcome | undefined,
): Promise<ComparedPage> => {
  const unknown = (note: string): ComparedPage => ({ pinId, pinnedId, result: "unknown", note });
  if (!outcome) return unknown(COMPARISON_FAILED);
  if ("note" in outcome) return unknown(outcome.note);
  try {
    if (!pictureUrl) return unknown("Its picture could not be read.");
    const pinned = new Uint8Array(await ky.get(pictureUrl, { timeout: UPLOAD_MS }).arrayBuffer());
    if (!(await looksDifferent(pinned, outcome.picture))) return { pinId, pinnedId, result: "same" };
    const pictureId = await uploadBlob(internalKey, Buffer.from(outcome.picture), UPLOAD_MS, "image/jpeg");
    return { pinId, pinnedId, result: "changed", pictureId };
  } catch (error) {
    console.error("[pinned-pages] could not compare a page", errorLabel(error));
    return unknown(COMPARISON_FAILED);
  }
};

const compare = async (internalKey: string, messageId: Id<"messages">) => {
  const read = () => convex.query(api.pinnedPages.comparison, { internalKey, messageId });
  const asked = await read();
  if (!asked) return void (await giveUp(internalKey, messageId));
  const { projectId } = asked;
  const input = await readCheckInput(projectId, internalKey);
  // Asked after the files were read, so what is compared is what this run left.
  const now = await read();
  if (!now) return void (await giveUp(internalKey, messageId));
  if (now.superseded) return void (await giveUp(internalKey, messageId, "The project had already changed again."));
  const outcome = await takePictures({
    projectId, input, pages: now.pins.map(({ path }) => path), isWanted: async () => (await read()) !== null,
  });
  if (!Array.isArray(outcome)) {
    // The sandbox also ends early when nobody waits any more.
    const isWanted = (await read()) !== null;
    return void (await giveUp(internalKey, messageId, isWanted ? outcome.note : undefined));
  }

  // One after the other: each holds two decoded pictures.
  const pages: ComparedPage[] = [];
  for (const [index, pin] of now.pins.entries()) pages.push(await comparePage(internalKey, pin, outcome[index]));
  let saved = false;
  try {
    saved = await convex.mutation(api.pinnedPages.finishComparison, { internalKey, messageId, pages });
  } finally {
    // The daily cleanup takes them when this fails.
    if (!saved) {
      for (const page of pages) {
        if (page.pictureId) await convex.mutation(api.system.releaseUpload, { internalKey, storageId: page.pictureId }).catch(() => {});
      }
    }
  }
};

/** Compares the pinned pages with their pictures after a run (#349). The run is over: this only adds to what it shows. */
export const comparePinnedPages = inngest.createFunction(
  {
    id: "compare-pinned-pages",
    // Every try is a sandbox and a build.
    retries: 0,
    concurrency: [{ key: "event.data.userId", limit: 1 }],
    triggers: [{ event: "pinned-page/compare" }],
    onFailure: async ({ event, step }) => {
      const internalKey = process.env.CODENAYA_CONVEX_INTERNAL_KEY;
      if (!internalKey) return;
      const { messageId } = event.data.event.data as { messageId: Id<"messages"> };
      await step.run("mark-failed", () => giveUp(internalKey, messageId, COMPARISON_FAILED));
    },
  },
  async ({ event, step }) => {
    const internalKey = process.env.CODENAYA_CONVEX_INTERNAL_KEY;
    if (!internalKey) throw new NonRetriableError("CODENAYA_CONVEX_INTERNAL_KEY is not configured");
    const { messageId } = event.data as { messageId: Id<"messages"> };
    // One step: the pictures are too large to hand to a next one.
    await step.run("compare", async () => {
      try {
        await compare(internalKey, messageId);
      } catch (error) {
        console.error("[pinned-pages] could not compare", errorLabel(error));
        await giveUp(internalKey, messageId, COMPARISON_FAILED);
      }
    });
  },
);
