type BuildStep = { tool?: string; status: string };

/** How long a run's end may wait for the last files to reach the preview before its errors show anyway. */
export const RUN_END_RELOAD_LIMIT_MS = 30_000;

/**
 * Whether the preview loads again once a run ended. One that changed files may have
 * lost HMR or left errors from half-written files; so may a build-checking run (#774).
 * Its final step update can arrive with activeRun=null, so include a check last
 * observed running. Chat-only runs stay put.
 */
export const needsRunEndReload = (filesChanged: boolean, steps: readonly BuildStep[]) =>
  filesChanged || steps.some((step) => step.tool === "checkBuild");
