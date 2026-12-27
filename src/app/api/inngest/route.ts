import { serve } from "inngest/next";

import { inngest } from "@/inngest/client";
import { seedSwarm } from "@/features/conversations/inngest/seed-swarm";
import { swarmWorker } from "@/features/conversations/inngest/swarm-worker";
import { startBotOnEvent } from "@/features/bots/inngest/start-bot-on-event";
import { startDueBots } from "@/features/bots/inngest/start-due-bots";
import { generateTitle } from "@/features/conversations/inngest/generate-title";
import { processMessage } from "@/features/conversations/inngest/process-message";
import { stopRepairSandboxes } from "@/features/conversations/inngest/stop-repair-sandboxes";
import { watchForChat } from "@/features/conversations/inngest/watch-for-chat";
import { generateSketch, genesisEnabled } from "@/features/genesis/inngest/generate-sketch";
import { importGithubRepo } from "@/features/projects/inngest/import-github-repo";
import { exportToGithub } from "@/features/projects/inngest/export-to-github";
import { pushToGithub } from "@/features/projects/inngest/push-to-github";
import { fixFailedChecks } from "@/features/projects/inngest/fix-failed-checks";
import { pullFromGithub } from "@/features/projects/inngest/pull-from-github";
import { syncFolderRepo } from "@/features/projects/inngest/folder-repo";
import { buildSandboxTemplate } from "@/features/sandbox-preview/inngest/build-sandbox-template";
import { sweepRevokedRuntimes } from "@/features/sandbox-preview/inngest/sweep-revoked-runtimes";
import { comparePinnedPages } from "@/features/pinned-pages/inngest/compare-pinned-pages";
import { takePinPicture } from "@/features/pinned-pages/inngest/take-pin-picture";
import { rewrapEnvKeys } from "@/features/integrations/inngest/rewrap-env-keys";

// Create an API that serves zero functions
export const { GET, POST, PUT } = serve({
  client: inngest,
  functions: [
    processMessage,
    generateTitle,
    // It listens to the title's event, so off means it isn't there at all.
    ...(genesisEnabled() ? [generateSketch] : []),
    stopRepairSandboxes,
    swarmWorker,
    seedSwarm,
    importGithubRepo,
    exportToGithub,
    pushToGithub,
    pullFromGithub,
    syncFolderRepo,
    fixFailedChecks,
    sweepRevokedRuntimes,
    buildSandboxTemplate,
    rewrapEnvKeys,
    startDueBots,
    startBotOnEvent,
    watchForChat,
    takePinPicture,
    comparePinnedPages,
  ],
});