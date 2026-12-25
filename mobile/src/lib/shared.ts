// Web app code the phone reuses as is. Metro reaches it through `watchFolders`
// in metro.config.js.
import { type AgentStep, FILE_WRITE_TOOLS } from "../../../src/features/conversations/agent-steps";

export {
  type AgentStep,
  BUILD_VERIFIED,
  STUCK_REASONS,
  stuckFilePath,
  buildPathIndex,
  closeOpenSteps,
  sanitizeAgentText,
  splitKeptText,
  toolLabels,
  unfinishedLabel,
  unfinishedStep,
  withLiveSteps,
} from "../../../src/features/conversations/agent-steps";
export {
  MAX_CHAT_IMAGE_BYTES,
  MAX_CHAT_IMAGES,
  isChatImageType,
} from "../../../src/features/conversations/chat-images";
export { ENV_VAR_SAVED, ENV_VAR_SKIPPED, MAX_ANSWER_LENGTH } from "../../../src/features/conversations/run-questions";
export {
  PLAN_MODE,
  SWARM_MODE,
  buildPlanMessage,
  diagnoseStuckMessage,
  isPlanReply,
} from "../../../src/features/conversations/plan-mode";
export { creditsFor, endingCard, keptModel, stuckStepUp, withoutBilling } from "../../../src/features/conversations/ending-card";
export type { EndingAction, RunCredits } from "../../../src/features/conversations/ending-card";
export { CONTINUE_MESSAGE } from "../../../src/features/conversations/run-progress";
export { AUTO_MODEL_ID } from "../../../src/features/ai-providers/auto-route";
export type { AgentModelChoice } from "../../../src/features/conversations/agent-models";
export { envCatalog, platformProviderId, resolveCatalogModel } from "../../../src/features/ai-providers/platform";
export { type CatalogModel, type PublicCatalogModel, pickableModels } from "../../../src/features/ai-providers/catalog";
export {
  AI_PROVIDER_IDS,
  AI_PROVIDERS,
  type AiProviderId,
  MAX_CUSTOM_MODEL_IDS,
  PLATFORM_PROVIDER,
  type ProviderModel,
  keyGroupLabel,
  keyModels,
  modelAcceptsImages,
  modelIdsFor,
  pickerKeys,
  runModelLabel,
} from "../../../src/features/ai-providers/registry";
export { userMessageBlocks } from "../../../src/features/conversations/user-message";
export { splitSlashSkills } from "../../../src/features/skills/parse-slash";
export { type Todo, liveTodoProgress, todoStateLabel } from "../../../src/features/conversations/run-todos";
export { getProvider, listVisibleProviders } from "../../../src/features/integrations/catalog";
export { classifyEnvKey, isValidEnvKey } from "../../../src/features/integrations/env-keys";
export { BUILTIN_SKILL_ATTRIBUTIONS, BUILTIN_SKILLS } from "../../../src/features/skills/builtin";
export { SKILL_BODY_MAX_LENGTH, validateSkill } from "../../../src/features/skills/limits";
export { STARTER_TEMPLATES } from "../../../src/features/templates/templates";
export { getFirstRunProgress } from "../../../src/features/projects/utils/first-run";
export { parseGithubRepo } from "../../../src/features/projects/utils/github-repo";
export {
  buildFlatFileList,
  getChangedFiles,
  getRemovedPaths,
  hasRootPackageJson,
} from "../../../src/features/sandbox-preview/utils/file-tree";
export { type BootPhase, isBootPhase } from "../../../src/features/sandbox-preview/utils/boot-phase";
export { SANDBOX_GONE } from "../../../src/features/sandbox-preview/utils/sandbox-error";
export { BOOT_OUT_OF_TIME, afterBootStream } from "../../../src/features/sandbox-preview/utils/boot-stream-end";
export { PLATFORM_UNAVAILABLE_MESSAGE } from "../../../src/features/billing/credits";
export { leadUsageLine } from "../../../src/features/conversations/lead-chat";
export { goalCreditsLine, goalShown, goalStatusLine } from "../../../src/features/conversations/goal";
export { formatCredits } from "../../../src/features/billing/plans";
export { formatResetTime, usageView } from "../../../src/features/billing/usage";

/** "12s", "1m 5s": same as the web's src/lib/format-duration.ts. */
export const formatDuration = (ms: number) => {
  const seconds = Math.max(1, Math.round(ms / 1000));
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  return `${minutes}m ${seconds % 60}s`;
};

/** How many files finished steps wrote, renamed or deleted: same as the web's run-rows.ts. */
export const changedCount = (steps: AgentStep[]) =>
  new Set(
    steps
      .filter((step) => step.status === "done" && FILE_WRITE_TOOLS.has(step.tool ?? ""))
      .flatMap((step) => (step.tool === "renameFile" ? (step.targets ?? []).slice(0, 1) : (step.targets ?? []))),
  ).size;
