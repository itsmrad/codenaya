import { NonRetriableError } from "inngest";

import { readCheckInput } from "@/features/conversations/inngest/tools/check-build";
import type { PageOutcome } from "@/features/sandbox-preview/server/open-app";
import { inngest } from "@/inngest/client";
import { convex } from "@/lib/convex-client";
import { errorLabel } from "@/lib/convex-error";
import { uploadBlob } from "@/lib/upload-blob";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { PICTURE_FAILED } from "../pinned-pages";
import { UPLOAD_MS, takePictures } from "../server/take-pictures";

/** The page as the project's current files show it. Null when nobody waits for it any more. */
const picturePage = async (internalKey: string, pinId: Id<"pinnedPages">): Promise<PageOutcome | null> => {
  const readWanted = () => convex.query(api.pinnedPages.wanted, { internalKey, pinId });
  const pin = await readWanted();
  if (!pin) return null;
  const outcome = await takePictures({
    projectId: pin.projectId,
    input: await readCheckInput(pin.projectId, internalKey),
    pages: [pin.path],
    isWanted: async () => (await readWanted()) !== null,
  });
  return Array.isArray(outcome) ? outcome[0] : outcome;
};

const savePicture = async (internalKey: string, pinId: Id<"pinnedPages">, picture: Uint8Array) => {
  const pictureId = await uploadBlob(internalKey, Buffer.from(picture), UPLOAD_MS, "image/jpeg");
  let saved = false;
  try {
    saved = await convex.mutation(api.pinnedPages.finish, { internalKey, pinId, result: { pictureId } });
  } finally {
    // The daily cleanup takes it when this fails.
    if (!saved) await convex.mutation(api.system.releaseUpload, { internalKey, storageId: pictureId }).catch(() => {});
  }
};

const failPin = (internalKey: string, pinId: Id<"pinnedPages">, note: string) =>
  convex.mutation(api.pinnedPages.finish, { internalKey, pinId, result: { note } });

/** Takes the picture of a pinned page (#349). */
export const takePinPicture = inngest.createFunction(
  {
    id: "take-pin-picture",
    // Every try is a sandbox and a build; the user can ask again.
    retries: 0,
    concurrency: [{ key: "event.data.userId", limit: 1 }],
    triggers: [{ event: "pinned-page/picture" }],
    onFailure: async ({ event, step }) => {
      const internalKey = process.env.CODENAYA_CONVEX_INTERNAL_KEY;
      if (!internalKey) return;
      const { pinId } = event.data.event.data as { pinId: Id<"pinnedPages"> };
      await step.run("mark-failed", () => failPin(internalKey, pinId, PICTURE_FAILED));
    },
  },
  async ({ event, step }) => {
    const internalKey = process.env.CODENAYA_CONVEX_INTERNAL_KEY;
    if (!internalKey) throw new NonRetriableError("CODENAYA_CONVEX_INTERNAL_KEY is not configured");
    const { pinId } = event.data as { pinId: Id<"pinnedPages"> };
    // One step: a picture is too large to hand to a next one.
    await step.run("take-picture", async () => {
      try {
        const outcome = await picturePage(internalKey, pinId);
        if (!outcome) return;
        if ("picture" in outcome) await savePicture(internalKey, pinId, outcome.picture);
        else await failPin(internalKey, pinId, outcome.note);
      } catch (error) {
        console.error("[pinned-pages] could not take a picture", errorLabel(error));
        await failPin(internalKey, pinId, PICTURE_FAILED);
      }
    });
  },
);
