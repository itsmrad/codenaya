import { APP_NOT_OPENING, BUILD_CHECK_UNFINISHED, BUILD_VERIFIED, toolResultError } from "@/features/conversations/agent-steps";
import { SANDBOX_TIMEOUT_MS, STEP_BUDGET_MS, checkProjectBuild, type readCheckInput } from "@/features/conversations/inngest/tools/check-build";
import type { PageOutcome } from "@/features/sandbox-preview/server/open-app";
import { getSandboxPool } from "@/features/sandbox-preview/server/provider/registry";
import type { Sandbox } from "@/features/sandbox-preview/server/provider/types";

import type { Id } from "../../../../convex/_generated/dataModel";

/** How often a running job asks whether its pictures are still wanted. */
export const WANTED_POLL_MS = 5_000;
const CREATE_MS = 30_000;
/** Storing one picture. */
export const UPLOAD_MS = 10_000;

/** Why the app never got as far as the page, from the check's result. */
const noPageNote = (result: string) => {
  if (result.startsWith(BUILD_CHECK_UNFINISHED)) return "The build did not finish. Try again.";
  if (result.startsWith(BUILD_VERIFIED) || result.startsWith(APP_NOT_OPENING)) {
    return "The app builds, but its first page could not be opened in a browser.";
  }
  return toolResultError({ data: result })
    ? "The app doesn't build right now. Fix that, then try again."
    : "This kind of project can't be opened for a picture.";
};

/** Ends the sandbox, and with it the build, once nobody waits for its pictures. Returns how to stop asking. */
const endWhenUnwanted = (sandbox: Sandbox, isWanted: () => Promise<boolean>) => {
  const timer = setInterval(async () => {
    // Not known is still wanted.
    if (await isWanted().catch(() => true)) return;
    clearInterval(timer);
    await sandbox.kill().catch(() => {}); // The provider ends it at its timeout anyway.
  }, WANTED_POLL_MS);
  return () => clearInterval(timer);
};

/**
 * Builds the files in a sandbox of its own and opens the pages there. One outcome
 * for each, in order, or why the app never got as far.
 */
export const takePictures = async (
  { projectId, input: { files, paths, setup, secrets, hasNoVariables }, pages, isWanted }: {
    projectId: Id<"projects">;
    input: Awaited<ReturnType<typeof readCheckInput>>;
    pages: string[];
    isWanted: () => Promise<boolean>;
  },
): Promise<PageOutcome[] | { note: string }> => {
  const deadline = Date.now() + STEP_BUDGET_MS;
  const pool = getSandboxPool();
  if (!pool) return { note: "No sandbox is set up to take pictures." };
  const sandbox = await pool.create({
    timeoutMs: SANDBOX_TIMEOUT_MS, metadata: { projectId, purpose: "pin-picture" }, requestTimeoutMs: CREATE_MS,
  });
  const stopAsking = endWhenUnwanted(sandbox, isWanted);
  try {
    let outcomes: PageOutcome[] | undefined;
    const result = await checkProjectBuild({
      files, paths, setup, secrets, sandbox, deadline, hasEnvVars: !hasNoVariables,
      pages,
      onPages: (opened) => { outcomes = opened; },
    });
    return outcomes ?? { note: noPageNote(result) };
  } finally {
    stopAsking();
    await sandbox.kill().catch(() => {}); // The same.
  }
};
