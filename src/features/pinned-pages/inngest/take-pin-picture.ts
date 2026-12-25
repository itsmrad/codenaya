import { NonRetriableError } from "inngest";

import { APP_NOT_OPENING, BUILD_CHECK_UNFINISHED, BUILD_VERIFIED, toolResultError } from "@/features/conversations/agent-steps";
import { SANDBOX_TIMEOUT_MS, STEP_BUDGET_MS, checkProjectBuild, readCheckInput } from "@/features/conversations/inngest/tools/check-build";
import type { PageOutcome } from "@/features/sandbox-preview/server/open-app";
import { getSandboxPool } from "@/features/sandbox-preview/server/provider/registry";
import type { Sandbox } from "@/features/sandbox-preview/server/provider/types";
import { inngest } from "@/inngest/client";
import { convex } from "@/lib/convex-client";
import { errorLabel } from "@/lib/convex-error";
import { uploadBlob } from "@/lib/upload-blob";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { PICTURE_FAILED } from "../pinned-pages";

const UPLOAD_MS = 10_000;
/** How often a running job asks whether its picture is still wanted. */
export const WANTED_POLL_MS = 5_000;
const CREATE_MS = 30_000;

/** Why the app never got as far as the page, from the check's result. */
const noPageNote = (result: string) => {
  if (result.startsWith(BUILD_CHECK_UNFINISHED)) return "The build did not finish. Try again.";
  if (result.startsWith(BUILD_VERIFIED) || result.startsWith(APP_NOT_OPENING)) {
    return "The app builds, but its first page could not be opened in a browser.";
  }
  return toolResultError({ data: result })
    ? "The app doesn't build right now. Fix that, then try again."
    : "Only Vite, Next.js and TanStack Start projects can be opened for a picture.";
};

/** Ends the sandbox, and with it the build, once nobody waits for the picture. Returns how to stop asking. */
const endWhenUnwanted = (sandbox: Sandbox, isWanted: () => Promise<boolean>) => {
  const timer = setInterval(async () => {
    // Not known is still wanted.
    if (await isWanted().catch(() => true)) return;
    clearInterval(timer);
    await sandbox.kill().catch(() => {}); // The provider ends it at its timeout anyway.
  }, WANTED_POLL_MS);
  return () => clearInterval(timer);
};

/** Builds the project's current files in a sandbox of its own and opens the page there. Null when nobody waits for it any more. */
const picturePage = async (internalKey: string, pinId: Id<"pinnedPages">): Promise<PageOutcome | null> => {
  const deadline = Date.now() + STEP_BUDGET_MS;
  const readWanted = () => convex.query(api.pinnedPages.wanted, { internalKey, pinId });
  const pin = await readWanted();
  if (!pin) return null;
  const pool = getSandboxPool();
  if (!pool) return { note: "No sandbox is set up to take pictures." };
  const { projectId, path } = pin;
  const { files, paths, setup, secrets, hasNoVariables } = await readCheckInput(projectId, internalKey);
  const sandbox = await pool.create({
    timeoutMs: SANDBOX_TIMEOUT_MS, metadata: { projectId, purpose: "pin-picture" }, requestTimeoutMs: CREATE_MS,
  });
  const stopAsking = endWhenUnwanted(sandbox, async () => (await readWanted()) !== null);
  try {
    let outcome: PageOutcome | undefined;
    const result = await checkProjectBuild({
      files, paths, setup, secrets, sandbox, deadline, hasEnvVars: !hasNoVariables,
      pages: [path],
      onPages: ([page]) => { outcome = page; },
    });
    return outcome ?? { note: noPageNote(result) };
  } finally {
    stopAsking();
    await sandbox.kill().catch(() => {}); // The same.
  }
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
