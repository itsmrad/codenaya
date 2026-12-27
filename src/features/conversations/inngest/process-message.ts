import { type AgentResult, createAgent, createNetwork, type TextMessage, type Tool } from '@inngest/agent-kit';

import { inngest } from "@/inngest/client";
import { Doc, Id } from "../../../../convex/_generated/dataModel";
import { NonRetriableError } from "inngest";
import { convex } from "@/lib/convex-client";
import { api } from "../../../../convex/_generated/api";
import {
  CODING_AGENT_PROMPT_NO_SCAFFOLD,
  CODING_AGENT_SYSTEM_PROMPT,
  EXPO_NOTE,
  TANSTACK_START_NOTE,
  BUILD_CHECK_RESERVE_INNGEST_STEPS,
  MAX_AGENT_STEPS,
  MAX_RUN_INNGEST_STEPS,
  STARTER_NOTES,
  STEER_NOTE,
  STEP_BUDGET_NOTE,
  OUT_OF_CREDITS_NOTE,
  OUT_OF_CREDITS_REPLY,
  SWARM_DELEGATE_NUDGE,
  envVarsPromptSection,
} from "./constants";
import { DEFAULT_CONVERSATION_TITLE } from "../constants";
import { designKitNote, designKitSection, isDesignKit, pickDesignKit } from "../design-kits";
import { parseStyle, worldNamed, worldsFor, type Style } from "../design-kits/style";
import { createSearchFilesTool } from './tools/search-files';
import { createReadFilesTool } from './tools/read-files';
import { createListFilesTool } from './tools/list-files';
import { createRegistryCheck } from './tools/post-write-checks';
import { createUpdateFileTool } from './tools/update-file';
import { createEditFileTool } from './tools/edit-file';
import { createCreateFilesTool } from './tools/create-files';
import { createCreateFolderTool } from './tools/create-folder';
import { createCreateImageTool } from './tools/create-image';
import { createRenameFileTool } from './tools/rename-file';
import { createDeleteFilesTool } from './tools/delete-files';
import { createWriteFilesTool } from './tools/write-files';
import { getFileByAgentId } from './tools/get-file';
import { buildProjectTreePromptSection, getProjectFiles, indexProjectFiles } from './tools/paths';
import { createScrapeUrlsTool } from './tools/scrape-urls';
import { createRequestEnvVarTool } from './tools/request-env-var';
import { createSetEnvVarFromRefTool } from './tools/set-env-var-from-ref';
import { createLoadSkillTool } from './tools/load-skill';
import { LEAD_PROMPT, LEAD_TOOLS, createLeadTools } from './tools/lead-chats';
import { createTellMeWhenTool } from './tools/tell-me-when';
import { createScaffoldExpoAppTool } from './tools/scaffold-expo-app';
import { createScaffoldViteAppTool } from './tools/scaffold-vite-app';
import { createCheckBuildTool } from './tools/check-build';
import { TODO_PROMPT, createUpdateTodosTool } from './tools/update-todos';
import { TODO_TOOL } from '../run-todos';
import { MAX_PROOF_REQUEST, PROOF_AGENT_NAME, PROOF_SYSTEM_PROMPT, parseProofPoints, proofPointsPromptSection } from './lib/proof-points';
import { proofNote } from '../proof-points';
import { MAX_READING_REQUEST, READING_AGENT_NAME, STARTING_WORLDS, PICKED_WORLD_LINE, parseReading, readingPrompt, readingSection, type Reading } from '../reading';
import { createReportGoalTool } from './tools/report-goal';
import { createTrySetupTool } from './tools/try-setup';
import {
  BUILD_CHECK_RESERVE_STEPS,
  BUILD_FAILED_NOTE,
  BUILD_REPAIR_NUDGE,
  createBuildCheckGate,
  needsBuildRepair,
  unverifiedBuildNote,
  mayHaveWritten,
  wroteFiles,
} from './build-check-gate';
import { repairBuild, repairOutcome } from './build-repair';
import { STUCK_FALLBACK_REPLY, createLoopGuard, stuckNote } from './loop-detector';
import { RECENT_MESSAGES, chatMemory, firstRecentRequest } from '../agent-memory';
import type { AgentModelChoice } from '../agent-models';
import {
  type RunModel,
  ModelChoiceError,
  ProviderKeyError,
  RUN_IMAGES_REFUSED_MESSAGE,
  isProviderKeyRejection,
  keyRejectedReply,
  resolveRunModel,
  runStartRefusal,
} from '@/features/ai-providers/server/resolve-run-model';
import { AccessUnconfirmedError, InferenceGateMiddleware, createInferenceGate } from '@/features/ai-providers/server/inference-gate';
import { isPlatformKeyRefusal } from '@/features/ai-providers/server/platform-model';
import { PLAN_FAILURE_ENDINGS, planFailureOf, planFailureReply } from '@/features/ai-providers/server/chatgpt/plan-model';
import type { PlanFailure } from '@/features/ai-providers/server/chatgpt/failures';
import { CHATGPT_PROVIDER } from '@/features/ai-providers/registry';
import { ModelRelayMiddleware, chatRelayUrl, createRelayTurns, isRelayFailure } from '@/features/ai-providers/server/model-relay';
import { forceToolCall, withoutToolCalls, withPromptCache, withRequestSeen } from '@/features/ai-providers/server/agentkit-model';
import type { ModelPricing } from '@/features/ai-providers/catalog';
import { type TokenUsage, costUsd, creditLimitsEnforced, creditsForCost, estimateCall, textTokens, usageOfResponse } from '@/features/billing/credits';
import {
  type AgentStep,
  buildCheckLabel,
  buildPathIndex,
  stepsFromResponse,
  wordsSentBack,
  toolResultError,
  toolResultRecipeIds,
  turnHeartbeat,
} from '../agent-steps';
import { buildCheckScope } from '../build-check-scope';
import {
  buildIntegrationsPromptSection,
  buildMcpAgentTools,
  type McpToolBuildResult,
} from '@/features/integrations/server/mcp/build-agent-tools';
import {
  createConvexApprovalGate,
  createConvexAuditSink,
  createConvexEnvRefStore,
} from '@/features/integrations/server/mcp/convex-approval';
import {
  oauthConnectionNeedsRefresh,
  refreshExpiredOAuthConnections,
} from '@/features/integrations/server/oauth/refresh-connections';
import {
  resolveForcedSkills,
  resolveSkills,
} from '@/features/skills/server/resolve-skills';
import { buildSkillsPromptSection, buildSupabaseHintSection } from '@/features/skills/server/prompt';
import { createHandOffTool, startHandoff } from '@/features/bots/server/hand-off';
import {
  buildBotSection,
  mayRepairBuild,
  mayWriteFiles,
  policyApprovalGate,
  policyConnections,
  policyLimitTexts,
  policyMode,
  policyModelRefusal,
  policyRefusal,
  policyRequest,
  policySkills,
  policyTokenLimit,
  policyTools,
  tokensToward,
} from '@/features/bots/server/run-policy';
import { buildProjectInstructionsSection, buildRepositoryInstructionsSection, REPOSITORY_INSTRUCTION_PATHS } from '@/features/projects/instructions';
import type { ProjectTheme } from '@/features/projects/theme';
import { expoEnabled } from './expo-starter';
import { promptFramework, starterFramework } from './starter-only';
import { detectFramework, type Framework } from '@/features/sandbox-preview/utils/framework';
import { requestTitle } from './generate-title';
import { parseSlashSkills } from '@/features/skills/parse-slash';
import { IMAGE_ONLY_PROMPT, withImageParts } from './lib/image-prompt';
import { withMentionNote } from '../file-mentions';
import { withSelectedElements } from '../selected-elements';
import { type HistoryMessage, trimFileHistory } from "./lib/trim-file-history";
import { refuseUnknownTools, renameInvalidCalls } from "./lib/unknown-tools";
import {
  MAX_CUT_OFF_RETRIES,
  OUTPUT_LIMIT_NOTE,
  hitOutputLimit,
  markCutOffCalls,
  refuseCutOffCalls,
} from './lib/output-limit';
import { createEmptyReplies } from './lib/empty-reply';
import { decodeJsonArgs, decodeToolCalls, isTooEarly } from './lib/json-args';
import { AGENT_FAILURE_MESSAGE, DEFAULT_REPLY_MESSAGE, priorTurns } from './lib/conversation-history';
import { AI_NOT_CONFIGURED_MESSAGE, AI_UNAVAILABLE_UNCHANGED_MESSAGE, NO_ANSWER_MESSAGE, refusedRunReply } from '../failed-run-reply';
import { type RunEnding, refusalEnding } from '../run-ending';
import { startNextQueued } from '../server/start-queued';
import { startComparison } from '@/features/pinned-pages/server/start-comparison';
import {
  type MessageMode,
  PLAN_MODE,
  SWARM_MODE,
  ASIDE_PROMPT,
  PLAN_MODE_PROMPT,
  PLAN_MODE_TOOLS,
} from '../plan-mode';
import { GOAL_LIMIT_NOTE, GOAL_LIMIT_REPLY, goalNote } from '../goal';
import { LEAD_LIMIT_NOTE, LEAD_LIMIT_REPLY } from '../lead-chat';
import { splitSuggestions } from '../suggestions';
import { createRunCap } from './lib/run-cap';
import { createSupervision } from './lib/supervise';
import type { SwarmHelpers } from './lib/swarm-helpers';
import { type AddedTurnMessage, withAddedMessages } from './lib/added-messages';
import { HELPER_TOOLS } from './tools/helper-messages';
import { SWARM_DELEGATE_AGENT_NAME, swarmRequest, swarmRun } from './lib/swarm-run';

interface MessageEvent {
  messageId: Id<"messages">;
  conversationId: Id<"conversations">;
  projectId: Id<"projects">;
  /** Project owner. Optional only on events sent before #242. */
  ownerId?: string;
  message: string;
  /**
   * Requested model, on the platform or one of the user's keys. Optional, and a
   * bare platform model id on events sent before BYOK.
   */
  model?: string | AgentModelChoice;
  /** Plan mode (#120): read-only tools, and the reply is a plan. */
  mode?: MessageMode;
  /** This run is a round of that goal. */
  goalId?: Id<"chatGoals">;
};

/** The reply of a run that is refused before its model answered once. */
const refusedAtStart = (reason: string) =>
  refusedRunReply(reason === AI_NOT_CONFIGURED_MESSAGE ? AI_UNAVAILABLE_UNCHANGED_MESSAGE : reason);

/** The agent that runs the last step, with tools off. */
const SUMMARY_AGENT_NAME = "codenaya-summary";

export const processMessage = inngest.createFunction(
  {
    id: "process-message",
    middleware: [InferenceGateMiddleware, ModelRelayMiddleware],
    // At most two agent runs per user at once; more wait in the queue (#242).
    // One per project already holds: a message sent during a run waits for its end (ADR 0020).
    // Only a question asked beside it runs too (ADR 0024), and waits here while two others go.
    concurrency: [{ key: "event.data.ownerId", limit: 2 }],
    cancelOn: [
      {
        event: "message/cancel",
        if: "event.data.messageId == async.data.messageId",
      },
    ],
    triggers: [{ event: "message/sent" }],
    onFailure: async ({ event, step }) => {
      const { messageId, projectId } = event.data.event.data as MessageEvent;
      const internalKey = process.env.CODENAYA_CONVEX_INTERNAL_KEY;

      // Update the message with error content
      if (internalKey) {
        await step.run("update-message-on-failure", async () => {
          await convex.mutation(api.system.updateMessageContent, {
            internalKey,
            messageId,
            content: AGENT_FAILURE_MESSAGE,
            outcome: "error",
            ending: "error",
          });
        });
        // After a bot's run: a person's own failed run has paused what waits.
        await startNextQueued({ internalKey, projectId, step });
      }
    }
  },
  async ({ event, step, runId, logger, attempt, maxAttempts }) => {
    const {
      messageId,
      conversationId,
      projectId,
      message: sentMessage,
      model: requestedModel,
      mode: requestedMode,
      goalId,
    } = event.data as MessageEvent;
    let model = requestedModel;

    const internalKey = process.env.CODENAYA_CONVEX_INTERNAL_KEY;

    if (!internalKey) {
      throw new NonRetriableError("CODENAYA_CONVEX_INTERNAL_KEY is not configured");
    }

    // Get conversation for title generation check
    const conversation = await step.run("get-conversation", async () => {
      return await convex.query(api.system.getConversationById, {
        internalKey,
        conversationId,
      });
    });

    if (!conversation) {
      throw new NonRetriableError("Conversation not found");
    }

    /** Ends a run that did not succeed. A person's pauses what waits, a bot's doesn't (ADR 0020). */
    const unsuccessful = async () => {
      if (conversation.botId) await startNextQueued({ internalKey, projectId, step });
      return { success: false, messageId, conversationId };
    };

    // A bot's run (ADR 0017): what it may do, read once. Undefined for every run a user starts.
    const bot = conversation.botId
      ? await step.run("load-bot-policy", () => convex.query(api.botPolicy.getForRun, {
          internalKey, messageId, conversationId, projectId,
        }))
      : undefined;
    if (bot && !bot.allowed) {
      if (bot.reason) await step.run("bot-run-refused", () => convex.mutation(api.system.updateMessageContent, {
        internalKey, messageId, content: refusedRunReply(bot.reason!), outcome: "error", ending: refusalEnding(bot.reason!),
      }));
      return await unsuccessful();
    }
    const policy = bot?.policy;
    const message = policyRequest(policy, sentMessage);
    // A lead chat only plans and starts other chats, whatever the event asks for.
    const isLead = !policy && Boolean(conversation.lead);
    const modeOf = (asked: typeof requestedMode) => (isLead ? PLAN_MODE : policyMode(policy, asked));
    let mode = modeOf(requestedMode);

    // Read by the message, so an event can't claim another goal.
    const goal = goalId ? await step.run("load-goal", () => convex.query(api.chatGoals.getForRun, { internalKey, messageId })) : null;

    // Whether a lead chat started this run, and the credits it left for it. A request of the user's own in that chat has none.
    const leadTask = conversation.startedBy
      ? await step.run("load-lead-credits", () => convex.query(api.leadChats.creditsForRun, { internalKey, messageId }))
      : null;

    // Keep the durable ID and tag new results; numbers/null came from already-started old runs.
    const claim = (legacyStarted = false) => convex.mutation(api.credits.claimExecution, {
      internalKey, messageId, projectId, conversationId, runId, legacyStarted,
    });
    // A bot's run, a goal's round and a lead's task keep to their own limit where credits aren't enforced, too.
    const limited = creditLimitsEnforced() || policy !== undefined || goal !== null || Boolean(leadTask);
    const choiceOf = (picked: typeof model): AgentModelChoice =>
      picked && typeof picked === "object" ? picked : { modelId: picked ?? "" };
    const budget: unknown = await step.run("get-run-credit-limit", async () => {
      const admission = limited ? await claim() : null;
      // Decided once, here: a replay, or a run from before this check, reads as admitted.
      const refusal = admission?.allowed === false ? null
        : await runStartRefusal({ internalKey, projectId, choice: choiceOf(admission ? admission.runModel : model) });
      // Freeze whether to take an MCP snapshot without adding a step to runs
      // with no connections. Never persist the connection records themselves.
      let hasMcpConnections = true;
      try {
        hasMcpConnections = (await convex.query(api.system.getProjectMcpConnections, {
          internalKey, projectId,
        })).length > 0;
      } catch (error) {
        // An outage still takes the snapshot, preserving the nonfatal empty list.
        console.error("[process-message] MCP connection admission failed", error);
      }
      // A failed read throws: a supervised run must never start unsupervised.
      const project = policy ? null : await convex.query(api.system.getProjectById, { internalKey, projectId });
      return { version: 1, admission, refusal, hasMcpConnections, ...(project?.askBefore ? { askBefore: project.askBefore } : {}),
        ...(project?.runCreditLimit ? { runCreditLimit: project.runCreditLimit } : {}),
        ...(project?.thinkingEffort ? { effort: project.thinkingEffort } : {}),
        ...(project?.proof ? { proof: true } : {}) };
    });
    let admittedLimit: number | null = null;
    if (limited) {
      const current = budget as { version?: number; admission?: Awaited<ReturnType<typeof claim>> } | null;
      const admission = current && typeof current === "object" && current.version === 1 && current.admission
        ? current.admission : await step.run("claim-legacy-credit-admission", () => claim(true));
      if (!admission.allowed) {
        // A duplicate execution must never close or overwrite the admitted one.
        if (admission.reason) await step.run("credit-admission-refused", () => convex.mutation(api.system.updateMessageContent, {
          internalKey, messageId, content: refusedRunReply(admission.reason!), outcome: "error", ending: refusalEnding(admission.reason!),
        }));
        return await unsuccessful();
      }
      model = admission.runModel;
      mode = modeOf(admission.mode);
      admittedLimit = mode === SWARM_MODE ? null : budget === null || typeof budget === "number" ? budget : admission.limit;
    }

    // On the choice, so a swarm's helpers get it with the model.
    const effort = (budget as { effort?: AgentModelChoice['effort'] } | null)?.effort;
    if (effort) model = { ...choiceOf(model), effort };

    const planMode = mode === PLAN_MODE;

    // ─── Model and key ───
    //
    // Resolved in the function body, never in a step: a BYOK model closes over
    // the decrypted key, and Inngest persists step results. A key that cannot be
    // used ends the run with a pointer to settings; there is no fallback to the
    // platform key.
    let runModel: RunModel;
    try {
      const startRefusal = (budget as { refusal?: string | null } | null)?.refusal;
      if (startRefusal) throw new ModelChoiceError(startRefusal, 403);
      runModel = await resolveRunModel({ internalKey, projectId, choice: choiceOf(model) });
      const botRefusal = policyModelRefusal(policy, choiceOf(model), runModel);
      if (botRefusal) throw new ModelChoiceError(botRefusal, 403);
    } catch (error) {
      if (!(error instanceof ProviderKeyError) && !(error instanceof ModelChoiceError)) {
        throw error;
      }
      await step.run("ai-provider-key-unavailable", async () => {
        await convex.mutation(api.system.updateMessageContent, {
          internalKey,
          messageId,
          content: refusedAtStart(error.message),
          outcome: "error",
          ending: refusalEnding(error.message),
        });
      });
      return await unsuccessful();
    }

    // Every agent of the run makes its inferences inside this gate.
    const gate = createInferenceGate({
      internalKey, projectId, messageId, source: runModel.metering.source,
      refusalOf: policyRefusal(policy, { internalKey, messageId }),
      keyRefused: attempt > 0 ? runModel.keyRefused : undefined,
      lastTry: attempt + 1 >= (maxAttempts ?? Infinity),
    });

    // What the user is asked about first. Nothing in a run that started before there was a choice.
    const supervision = createSupervision({
      askBefore: policy || planMode ? undefined : (budget as { askBefore?: Doc<'projects'>['askBefore'] } | null)?.askBefore,
      internalKey, projectId, messageId, gate,
    });

    const creditLimit = runModel.metering.source === "platform" ? admittedLimit : null;
    let codingCostUsd = 0;
    let codingTokens = 0;
    const tokenLimit = policyTokenLimit(policy, runModel.metering.source);
    // Fixed at the start, so a change of the setting doesn't reach a run under way.
    const runCap = createRunCap({
      internalKey, messageId, source: runModel.metering.source,
      limit: (budget as { runCreditLimit?: number } | null)?.runCreditLimit,
    });
    const balanceUsed = () => creditLimit !== null && creditsForCost(codingCostUsd) >= creditLimit;
    const capReached = () => runCap.reached(creditsForCost(codingCostUsd));
    const outOfCredits = () => balanceUsed() || capReached() || codingTokens >= tokenLimit;
    // Without credits a new run can't start, so that is the one to tell.
    const stoppedByCap = () => capReached() && !balanceUsed();
    // The goal's own limit: the account may still have credits.
    const goalLimited = goal ? creditLimit !== null && creditLimit >= goal.creditsLeft : false;
    const leadLimited = leadTask ? creditLimit !== null && creditLimit >= leadTask.creditsLeft : false;
    const limitTexts = () => stoppedByCap() ? runCap.texts
      : policyLimitTexts(policy, creditLimit)
        ?? (goalLimited ? { note: GOAL_LIMIT_NOTE, reply: GOAL_LIMIT_REPLY } : undefined)
        ?? (leadLimited ? { note: LEAD_LIMIT_NOTE, reply: LEAD_LIMIT_REPLY } : undefined)
        ?? { note: OUT_OF_CREDITS_NOTE, reply: OUT_OF_CREDITS_REPLY };
    let creditStopped = false;

    const runKey = runModel.key;
    if (runKey) {
      await step.run("mark-ai-provider-key-used", async () => {
        await convex.mutation(api.system.markAiProviderKeyUsed, {
          internalKey,
          keyId: runKey._id,
        });
      });
    }

    // The provider refusing the user's key (401/402/quota) marks it invalid and
    // ends the run with a clear reply. Anything else fails the run as before.
    const rejectKey = async (key: NonNullable<RunModel["key"]>) => {
      await step.run("ai-provider-key-rejected", async () => {
        await convex.mutation(api.system.updateAiProviderKeyStatus, {
          internalKey,
          keyId: key._id,
          userId: key.userId,
          status: "invalid",
          statusMessage: "The provider rejected this key during an agent run.",
        });
        await convex.mutation(api.system.updateMessageContent, {
          internalKey,
          messageId,
          content: keyRejectedReply(key),
          outcome: "error",
          ending: "key",
        });
      });
      return await unsuccessful();
    };

    const endRunOnKeyRejection = async (error: unknown) => {
      if (!runKey || !isProviderKeyRejection(error)) {
        throw error;
      }
      return await rejectKey(runKey);
    };

    /** Ends the run on what stopped its calls on the user's ChatGPT plan. */
    const endRunOnPlanFailure = async (key: NonNullable<RunModel["key"]>, failure: PlanFailure) => {
      if (failure === "sign_in") {
        // OpenAI turned down a token that was still good by its date: only it can say if the sign-in is over.
        const { rejected } = await step.run("check-chatgpt-sign-in", async () => await runModel.checkKey?.() ?? { rejected: false });
        if (rejected) return await rejectKey(key);
      }
      const stopped = failure === "sign_in" ? "unavailable" : failure;
      await step.run("chatgpt-plan-stopped", () => convex.mutation(api.system.updateMessageContent, {
        internalKey, messageId, content: planFailureReply(stopped), outcome: "error", ending: PLAN_FAILURE_ENDINGS[stopped],
      }));
      return await unsuccessful();
    };

    const { checkKey } = runModel;
    if (runKey && checkKey) {
      const { rejected } = await step.run("check-ai-provider-key", checkKey);
      if (rejected) {
        return await rejectKey(runKey);
      }
    }

    // ─── Usage (ADR 0011) ───
    //
    // Running totals, rebuilt from the memoized inferences on every replay, so
    // each record step sends the run's total so far: a retried step changes
    // nothing, and one that failed is caught up by the next (or the final one).
    const usage: Required<Omit<TokenUsage, "fullPriceCacheTokens">> & TokenUsage & { costUsd: number } =
      { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, costUsd: 0 };
    let usageRecords = 0;
    // Input the prompt cache holds, 0 when the coding model has none.
    let cachedTokens = 0;
    // The coding or repair request being made and its model's price.
    let modelRequest: { body: unknown; pricing: ModelPricing | undefined } | undefined;
    /** For the gate: what a call costs if the user stops it. The user's own key has no price. */
    const callOf = () => modelRequest?.pricing && {
      source: runModel.metering.source, before: { ...usage }, ...estimateCall(modelRequest.body, modelRequest.pricing, cachedTokens),
    };
    const sendUsage = async (id: string) => {
      const totals = { ...usage };
      runCap.note(await step.run(id, async () => {
        try {
          await convex.mutation(api.credits.recordRunUsage, {
            internalKey,
            messageId,
            source: runModel.metering.source,
            endsCall: true,
            ...totals,
          });
        } catch (error) {
          console.error("[credits] failed to record run usage", error);
        }
        return await runCap.read();
      }));
    };
    /** `stepId`: for a call that is not one of the coding agent's turns, which `usageRecords` counts. */
    const recordUsage = async (raw: string | undefined, pricing: ModelPricing | undefined, stepId?: string) => {
      const tokens = usageOfResponse(raw);
      usage.inputTokens += tokens.inputTokens;
      usage.outputTokens += tokens.outputTokens;
      usage.cacheReadTokens += tokens.cacheReadTokens ?? 0;
      usage.cacheWriteTokens += tokens.cacheWriteTokens ?? 0;
      if (tokens.fullPriceCacheTokens) usage.fullPriceCacheTokens = (usage.fullPriceCacheTokens ?? 0) + tokens.fullPriceCacheTokens;
      const cost = pricing ? costUsd(pricing, tokens) : 0;
      usage.costUsd += cost;
      if (cachedTokens > 0 && tokens.inputTokens > 0) cachedTokens = tokens.inputTokens;
      codingCostUsd += cost;
      codingTokens += tokensToward(tokens);
      await sendUsage(stepId ?? `record-usage-${++usageRecords}`);
    };

    // Fetch recent messages for conversation context
    const memory = await step.run("get-recent-messages", async () => {
      const read = (limit: number) => convex.query(api.system.getRecentMessages, { internalKey, conversationId, limit });
      const last = await read(RECENT_MESSAGES);
      // Questions asked before this one must not push out the request that is being worked on.
      const limit = last.find((msg) => msg._id === messageId)?.aside ? 2 * RECENT_MESSAGES : RECENT_MESSAGES;
      const recent = limit === RECENT_MESSAGES ? last : await read(limit);
      // A shorter chat is all there.
      const first = recent.length < limit ? undefined : firstRecentRequest(recent);
      const requests = first ? await convex
        .query(api.conversations.olderRequests, { internalKey, conversationId, before: first._creationTime })
        .catch((error) => {
          // The run can do without them.
          console.error("[process-message] older requests failed", error);
          return [];
        }) : [];
      return chatMemory(recent, requests, conversation.contextStartsAt);
    });
    // A run that started before there were older requests saved only the recent messages.
    const recentMessages = Array.isArray(memory) ? memory as unknown as typeof memory.recent : memory.recent;
    // A question asked beside this chat's run (ADR 0024). It is in plan mode, so it has only that mode's tools.
    const aside = recentMessages.find((msg) => msg._id === messageId)?.aside === true;
    // A question beside the lead's run only gets an answer.
    const leads = isLead && !aside;

    // Images and picked elements on the user message this run answers: the last one before it.
    const asked = recentMessages
      .slice(0, recentMessages.findIndex((msg) => msg._id === messageId))
      .findLast((msg) => msg.role === "user");
    const imageUrls = asked?.imageUrls ?? [];
    // The catalog can change between the send and this run (a queued run, a
    // retry): never send images to a model that can't read them (#322).
    if (imageUrls.length > 0 && !runModel.acceptsImages) {
      await step.run("images-refused", async () => {
        await convex.mutation(api.system.updateMessageContent, {
          internalKey,
          messageId,
          content: RUN_IMAGES_REFUSED_MESSAGE,
          outcome: "error",
          ending: "refused",
        });
      });
      return { success: false, messageId, conversationId };
    }
    // A message can be images alone; the agents still need a request to answer.
    const request = withSelectedElements(
      imageUrls.length > 0 && !message.trim() ? IMAGE_ONLY_PROMPT : message,
      asked?.elements,
    );

    // Earlier turns go to the model as chat messages, never in the system prompt.
    const earlierTurns = priorTurns(recentMessages, messageId, Array.isArray(memory) ? [] : memory.older);

    // ─── MCP integrations ───
    //
    // Resolved before the agent is created so discovered tools can be handed to it
    // and the connected services described in the system prompt.
    //
    // Live tool closures hold credentials and must be rebuilt outside steps.
    // Only admitted names are persisted, so discovery changes cannot turn a
    // saved refused call into an executable one on replay.
    //
    // Non-fatal by design. A project with a broken integration still gets a working
    // agent run with its file tools intact — the alternative is that one expired
    // token makes the product unusable.
    let mcpTools: Tool.Any[] = [];
    // Legacy budgets always take the snapshot, even with empty or failed discovery.
    const hasMcpConnections = (budget as { hasMcpConnections?: boolean } | null)?.hasMcpConnections ?? true;
    let mcpSummaries: string[] = [];
    let mcpServices: McpToolBuildResult['connectedServices'] = [];
    let mcpWarnings: string[] = [];
    let mcpBaselines: Array<{
      projectConnectionId: string;
      toolBaseline: Array<{ name: string; digest: string }>;
    }> = [];
    // Project owner, needed by checkBuild and the approval gate. Resolved from the
    // project row so those act on behalf of whoever owns the work.
    let mcpOwnerId: string | undefined;
    let projectInstructions: string | undefined;
    let projectNotes: Doc<'projects'>['notes'];
    let projectTheme: ProjectTheme | undefined;
    let chosenKit: string | undefined;
    let pickedWorld: { name: string; seed: string } | undefined;

    try {
      // Fetched unconditionally: checkBuild needs the owner whether or not this
      // project has any MCP connections.
      const project = await convex.query(api.system.getProjectById, {
        internalKey,
        projectId,
      });
      mcpOwnerId = project?.ownerId;
      projectInstructions = project?.instructions;
      projectNotes = project?.notes;
      projectTheme = project?.theme;
      chosenKit = project?.designKit;
      pickedWorld = project?.styleWorld;

      let entries = policyConnections(policy, await convex.query(api.system.getProjectMcpConnections, {
        internalKey,
        projectId,
      }));

      if (!hasMcpConnections || aside) entries = [];
      const hasExpiringOAuthConnection = entries.some(
        ({ connection }) => oauthConnectionNeedsRefresh(connection),
      );

      if (hasExpiringOAuthConnection) {
        const refreshTokens = (stepId: string) => step.run(
          stepId,
          async () => {
            // Re-read inside the durable step. Another run may have refreshed the
            // connection after the outer query, and the Convex lease below makes
            // refresh-token rotation single-writer across workers.
            const freshEntries = policyConnections(policy, await convex.query(
              api.system.getProjectMcpConnections,
              { internalKey, projectId },
            ));

            return await refreshExpiredOAuthConnections(
              freshEntries.map(({ connection }) => connection),
              {
                claim: async (args) =>
                  await convex.mutation(
                    api.system.claimUserConnectionRefresh,
                    {
                      internalKey,
                      projectId,
                      connectionId: args.connectionId as Id<"userConnections">,
                      leaseId: args.leaseId,
                      refreshSkewMs: args.refreshSkewMs,
                      leaseDurationMs: args.leaseDurationMs,
                    },
                  ),
                complete: async (args) =>
                  await convex.mutation(
                    api.system.completeUserConnectionRefresh,
                    {
                      internalKey,
                      projectId,
                      connectionId: args.connectionId as Id<"userConnections">,
                      leaseId: args.leaseId,
                      maskedPreview: args.maskedPreview,
                      scopes: args.scopes,
                      tokenExpiresAt: args.tokenExpiresAt,
                      ...args.sealed,
                    },
                  ),
                fail: async (args) =>
                  await convex.mutation(api.system.failUserConnectionRefresh, {
                    internalKey,
                    projectId,
                    connectionId: args.connectionId as Id<"userConnections">,
                    leaseId: args.leaseId,
                    reauthRequired: args.reauthRequired,
                  }),
              },
            );
          },
        );

        const readEntries = async () => policyConnections(policy, await convex.query(api.system.getProjectMcpConnections, {
          internalKey,
          projectId,
        }));
        let refreshReport = await refreshTokens("refresh-expired-oauth-connections");
        // Never hand the stale access token from the first query to discovery.
        // A failed terminal refresh is now needs_reauth and is excluded here.
        entries = await readEntries();

        // A run can outlast several tokens, and that step keeps its first
        // result, so each later expiry gets a step of its own.
        const expiries = entries
          .filter(({ connection }) => oauthConnectionNeedsRefresh(connection))
          .map(({ connection }) => `${connection._id}:${connection.tokenExpiresAt}`);
        if (expiries.length > 0) {
          refreshReport = await refreshTokens(`refresh-expired-oauth-connections-${expiries.join(",")}`);
          entries = await readEntries();
        }
        mcpWarnings.push(...refreshReport.warnings);

        // A transient refresh failure deliberately keeps the connection active
        // so a later run can retry. It must still be excluded from this run:
        // handing discovery the known-expired token would only produce another
        // Unauthorized request and could incorrectly turn a temporary outage
        // into a permanent needs_reauth state.
        entries = entries.filter(
          ({ connection }) => !oauthConnectionNeedsRefresh(connection),
        );
      }

      if (entries.length > 0) {
        const mcpContext = mcpOwnerId
          ? {
              internalKey,
              projectId,
              messageId,
            }
          : undefined;
        const askApproval = mcpContext && createConvexApprovalGate(mcpContext);
        // A slow answer takes up to 37 Inngest steps, and one reply can ask for many.
        const countedApprovalGate: typeof askApproval = askApproval && (async (request) => {
          if (gate.steps() >= MAX_RUN_INNGEST_STEPS) {
            return { approved: false, reason: "this run is at its step limit, so the user was not asked." };
          }
          const decision = await askApproval(request);
          gate.addSteps(decision.skippedSleeps ?? 0);
          return decision;
        });

        const built = await buildMcpAgentTools({
          entries,
          // Without a resolvable owner there is nobody to ask, so no gate is
          // passed and destructive tools refuse rather than run unreviewed.
          approvalGate: policyApprovalGate(policy, countedApprovalGate),
          audit: mcpContext ? createConvexAuditSink(mcpContext) : undefined,
          // Redacted values become refs bound to this run, for setEnvVarFromRef.
          storeEnvRefs: mcpOwnerId
            ? createConvexEnvRefStore({ internalKey, projectId, ownerId: mcpOwnerId, messageId })
            : undefined,
          // Correlates the `[mcp]` log lines with this Inngest run.
          runId,
        });

        mcpTools = built.tools;
        mcpSummaries = built.connectedSummaries;
        mcpServices = built.connectedServices;
        mcpWarnings.push(...built.warnings);
        mcpBaselines = built.baselinesToRecord;

        if (built.reauthConnectionIds.length > 0) {
          await step.run("mark-rejected-oauth-connections", async () => {
            for (const connectionId of built.reauthConnectionIds) {
              await convex.mutation(api.system.updateUserConnectionStatus, {
                internalKey,
                projectId,
                connectionId: connectionId as Id<"userConnections">,
                status: "needs_reauth",
                statusMessage:
                  "The provider rejected this key or sign-in. Reconnect the integration.",
              });
            }
          });
        }
      }
    } catch (error) {
      console.error("[process-message] MCP resolution failed", error);
      mcpWarnings = ["Integrations could not be loaded for this run."];
    }

    const admittedMcpNames = hasMcpConnections
      ? await step.run("admit-mcp-tool-names", () => planMode ? [] : mcpTools.map((tool) => tool.name))
      : [];
    const admittedTools = mcpTools.filter((tool) => admittedMcpNames.includes(tool.name));
    // Untouched when nothing was left out, and in plan mode (which has no integration tools
    // at all), so the cached prompt prefix stays the same.
    if (!planMode && admittedTools.length !== mcpTools.length) {
      mcpSummaries = mcpServices.flatMap(({ label, toolNames }) => {
        const names = toolNames.filter((name) => admittedMcpNames.includes(name));
        const excluded = toolNames.length - names.length;
        if (excluded > 0) mcpWarnings.push(`${label}: ${excluded} tool(s) were not loaded when this run started, so it cannot use them. The next message can.`);
        return names.length > 0 ? [`${label}: ${names.join(", ")}`] : [];
      });
    }
    mcpTools = admittedTools;

    // Persist newly-trusted baselines so the next run can detect drift. In a step
    // because it is a write with side effects, unlike discovery.
    if (mcpBaselines.length > 0) {
      await step.run("record-mcp-tool-baselines", async () => {
        for (const baseline of mcpBaselines) {
          await convex.mutation(api.system.setProjectConnectionToolBaseline, {
            internalKey,
            projectConnectionId:
              baseline.projectConnectionId as Id<"projectConnections">,
            toolBaseline: baseline.toolBaseline,
          });
        }
      });
    }

    // ─── Skills ───
    //
    // Only names and descriptions go in the prompt; loadSkill hands the agent a
    // body from this step's result, with no further Convex call. Bodies are not
    // secret, so persisting them is fine. Non-fatal, like MCP: a run without
    // skills still works. Skills the message forces with leading `/name`
    // tokens go in up-front with their bodies; the message is left as sent.
    const { skills, forced, unavailable } = await step.run("resolve-skills", async () => {
      try {
        const projectSkills = policySkills(policy, await convex.query(api.system.getProjectSkills, {
          internalKey,
          projectId,
        }));
        return {
          skills: resolveSkills(projectSkills),
          ...resolveForcedSkills(projectSkills, parseSlashSkills(message)),
        };
      } catch (error) {
        console.error("[process-message] skills resolution failed", error);
        return { skills: [], forced: [], unavailable: [] };
      }
    });

    // The project's paths at run start (#292), so the agent addresses files by
    // path without a listFiles call. Non-fatal: listFiles still works.
    const projectTree = await step.run("get-project-tree", async () => {
      try {
        return buildProjectTreePromptSection(await getProjectFiles(internalKey, projectId));
      } catch (error) {
        console.error("[process-message] project tree failed", error);
        return "";
      }
    });

    // The project's own AGENTS.md or CLAUDE.md, read each run so an edit counts on
    // the next one. Non-fatal: the agent can still read the file itself.
    const repositoryInstructions = await step.run("get-repository-instructions", async () => {
      try {
        const { byPath } = indexProjectFiles(await getProjectFiles(internalKey, projectId));
        for (const path of REPOSITORY_INSTRUCTION_PATHS) {
          const entry = byPath.get(path)?.file;
          const file = entry && await getFileByAgentId(internalKey, projectId, entry._id);
          const section = buildRepositoryInstructionsSection(path, file?.content ?? "");
          if (section) return section;
        }
      } catch (error) {
        console.error("[process-message] repository instructions failed", error);
      }
      return "";
    });

    // Swarm workers get the same text (see swarmRun).
    const projectGuidance = buildProjectInstructionsSection(projectInstructions, projectNotes, projectTheme) + repositoryInstructions;
    const firstRequest = recentMessages.find(({ role }) => role === "user")?.content ?? message;
    // A modified app still has a framework even when it no longer matches a starter.
    const detected = await step.run("check-project-framework", async () => {
      const files = await convex.query(api.system.getProjectFiles, { internalKey, projectId });
      const pathOf = buildPathIndex(files);
      const paths = files.filter((file) => file.type === "file").flatMap((file) => {
        const path = pathOf(file._id);
        return path ? [path] : [];
      });
      return { starter: starterFramework(files), framework: detectFramework(paths) };
    });
    // With the switch off an Expo project runs as one of a framework we don't know, as it did before.
    const known = (value: Framework | null) => value === "expo" && !expoEnabled() ? null : value;
    const starter = known(detected.starter);
    const framework = known(detected.framework);
    // A failed seed must not turn an explicit Next or Start request into a Vite app on retry.
    const app = starter ?? framework ?? promptFramework(firstRequest);
    // A new app gets one design to build from, the user's pick or ours. A saved theme or a picture already sets the look,
    // and an app with files of its own is never restyled. The kits are web code, so a phone app gets none.
    const kitAllowed = !policy && !planMode && !projectTheme && imageUrls.length === 0 && app !== "expo";
    const pickedKit = !kitAllowed ? null : await step.run("pick-design-kit", async () => {
      try {
        const files = await convex.query(api.system.getProjectFiles, { internalKey, projectId });
        if (files.length > 0 && starterFramework(files) === null) return null;
        if (isDesignKit(chosenKit)) return chosenKit;
        return pickDesignKit([...recentMessages.filter(({ role }) => role === "user").map(({ content }) => content), message].join("\n"), projectId)
          // Words that name a look no kit has do not undo a style picked on a card.
          ?? (pickedWorld ? worldNamed(pickedWorld.name, "", pickedWorld.seed)?.kit ?? null : null);
      } catch (error) {
        console.error("[process-message] design kit failed", error);
        return null;
      }
    });
    /** One call of the small model before the coding agent, charged like the rest of the run: its answer, "" for none. */
    const askSmallModel = async (name: string, system: string, prompt: string, usageStep: string) => {
      const agent = createAgent({
        name,
        system,
        model: withRequestSeen(runModel.title(0), (body) => {
          modelRequest = { body, pricing: runModel.metering.title };
        }),
      });
      const { output, raw } = await gate.run(() => agent.run(prompt, { step }), callOf);
      await recordUsage(raw, runModel.metering.title, usageStep);
      const answer = output.find((m) => m.type === "text" && m.role === "assistant");
      if (answer?.type !== "text") return "";
      return typeof answer.content === "string" ? answer.content : answer.content.map(({ text }) => text).join("");
    };
    const reads = !policy && !planMode && (starter !== null || pickedKit !== null);
    const composes = pickedKit !== null && !isDesignKit(chosenKit);
    // The name of a picked style is no wish: a colour word in it is not theirs. Cut, because all this runs again on every replay.
    const ownWords = (text: string) => text.slice(0, MAX_READING_REQUEST).replace(PICKED_WORLD_LINE, "");
    const words = ownWords([...new Set([...recentMessages.filter(({ role }) => role === "user").map(({ content }) => content), message])].join("\n\n"));
    const lookRequest = ownWords(firstRequest);
    // Kept for every replay: other projects of the owner may start meanwhile.
    const recentStyles = (composes && await step.run("recent-styles", () =>
      convex.query(api.system.getRecentStyles, { internalKey, projectId }).catch((error) => {
        console.error("[process-message] recent styles failed", error);
        return null;
      }))) || [];
    const picked = composes && pickedWorld ? worldNamed(pickedWorld.name, words, pickedWorld.seed) : null;
    const worlds = picked ? [picked] : !reads ? [] : worldsFor(words, projectId, recentStyles.flatMap((used) => Object.values(used)), STARTING_WORLDS);
    // What the person means (feeling, wishes, look), read once an app is to be started: nothing is built yet, or only the starter.
    const readPerson = async (): Promise<Reading | null> => {
      try {
        const read = parseReading(await askSmallModel(READING_AGENT_NAME, readingPrompt(worlds), words, "record-reading-usage"), worlds);
        // A saved theme already holds the colours they picked.
        return read && projectTheme ? { ...read, coloursAsked: false } : read;
      } catch (error) {
        if (error instanceof AccessUnconfirmedError) throw error;
        // The run can do without it. A refusal meets the coding agent too, which reports it.
        console.error("[process-message] reading the request failed", error);
        return null;
      }
    };
    const reading = reads ? await readPerson() : null;
    // The colours they asked for: null means none, undefined that nobody read the request, so the kit looks for them in the words.
    const askedColours = reading ? (reading.coloursAsked && reading.style?.colours) || null : undefined;
    // A style picked on a card is the only starting point, so it stays as shown but for what their own words change.
    const style: Style | null = composes ? reading?.style ?? parseStyle({}, worlds) : null;
    // The user's own pick of a kit, else the style made for them.
    const look = composes ? style : pickedKit;
    const designKit = style?.kit ?? pickedKit;
    if (style) {
      // Only a name of ours is kept, nothing a model or the user wrote.
      const world = worlds.find(({ name }) => name === style.name)?.name;
      await step.run("save-style-used", () =>
        convex.mutation(api.system.saveStyleUsed, { internalKey, projectId, style: { kit: style.kit, fonts: style.fonts, ...(world ? { world } : {}) } })
          .catch((error) => { console.error("[process-message] saving the style failed", error); }));
    }
    // The Expo rules ride only on Expo runs, and reach swarm workers this way too.
    const guidance = (app === "expo" ? EXPO_NOTE : "") + projectGuidance + designKitSection(look, projectId, lookRequest, askedColours) + readingSection(reading, designKit !== null);

    // Most stable first, so the cacheable prefix is shared across runs (#295):
    // base, project instructions, the project's instruction file, skill index and integrations, then the project tree, forced
    // skills and plan mode.
    // Conversation goes in messages (see onStart).
    const swarm = await swarmRun({ ...(event.data as MessageEvent), ...(policy || isLead ? { mode } : {}), model, request: swarmRequest(earlierTurns, request), projectGuidance: guidance, supervised: supervision.active, runCap, internalKey, step });
    // A task checklist for the user (#257). Not in plan runs, lead chats (they plan), side questions, bots or swarm runs.
    const buildsAlone = !policy && !planMode && !aside && !leads && swarm.tools.length === 0;
    // What the run has to prove (#348), from the request alone: the agent that does the work doesn't pick them.
    const writeProofPoints = async () => {
      try {
        // The wishes are the request, already read once.
        const wishes = reading ? reading.wants.map((want) => `- ${want}`).join("\n") : request.slice(0, MAX_PROOF_REQUEST);
        const points = parseProofPoints(await askSmallModel(PROOF_AGENT_NAME, PROOF_SYSTEM_PROMPT, wishes, "record-proof-usage"));
        return points.length > 0 && await step.run("save-proof-points", () =>
          convex.mutation(api.proofPoints.start, { internalKey, messageId, texts: points })) ? points : [];
      } catch (error) {
        if (error instanceof AccessUnconfirmedError) throw error;
        // The run can do without them. A refusal meets the coding agent too, which reports it.
        console.error("[process-message] proof points failed", error);
        return [];
      }
    };
    const proofPoints = buildsAlone && (budget as { proof?: true } | null)?.proof ? await writeProofPoints() : [];
    // The points stand in the checklist's place.
    const todosOn = buildsAlone && proofPoints.length === 0;
    // Empty tools: swarm never started (another mode, or the kill switch). A live orchestrator always has delegateTasks.
    // A bot neither gets the first-build prompt nor ends the first build: that is the user's.
    const soloFirstBuild = !policy && !planMode && swarm.tools.length === 0 && await step.run(
      "check-first-build",
      () => convex.query(api.projects.conversationNeedsFirstBuildForServer, { internalKey, conversationId }),
    );
    const recoveryNote = starter === null && framework === null ? STARTER_NOTES[app].recovery : undefined;
    const firstBuildNote = recoveryNote ?? STARTER_NOTES[app].firstBuild;
    // Start's rules ride only on Start runs; the static prompt stays lean for every other app.
    const startApp = app === "tanstack-start";
    // Names only: the rows carry values, which must not reach the model.
    const envVarNames = await convex
      .query(api.system.getEnvVarsForSandbox, { internalKey, projectId })
      .then((rows) => rows.map(({ key }) => key))
      .catch((error) => {
        console.error("[env-vars] could not read the project's variable names", error);
        return undefined;
      });
    // Only Vite projects get scaffoldViteApp, so only their prompt names it. By framework alone:
    // plan mode shares a build run's prompt prefix, and says itself which tools it has.
    const basePrompt = app === "vite" ? CODING_AGENT_SYSTEM_PROMPT : CODING_AGENT_PROMPT_NO_SCAFFOLD;
    const systemPrompt = [
      basePrompt,
      startApp ? TANSTACK_START_NOTE : "",
      guidance,
      buildSkillsPromptSection(skills),
      buildSupabaseHintSection(skills),
      buildIntegrationsPromptSection(mcpSummaries, mcpWarnings),
      envVarsPromptSection(envVarNames, !policy),
      projectTree,
      buildSkillsPromptSection([], forced, unavailable),
      aside ? ASIDE_PROMPT : planMode ? PLAN_MODE_PROMPT : "",
      leads ? LEAD_PROMPT : "",
      swarm.promptNote,
      soloFirstBuild ? firstBuildNote : "",
      buildBotSection(policy),
      todosOn ? TODO_PROMPT : "",
      proofPointsPromptSection(proofPoints),
      // Stays last: a supervised run's prompt is the plain one with this appended.
      supervision.promptNote,
    ].join("");

    // A project seeded with the starter says so in the request, not the
    // system prompt, so the first turn builds on it (#338).
    const starterNote = policy || aside ? "" : [starter ? STARTER_NOTES[starter].inPlace : recoveryNote, designKitNote(look, projectId, lookRequest, askedColours)].filter(Boolean).join("\n\n");


    // Display only: mirrors the agent's tool calls onto the assistant message
    // for the chat panel's activity block. Each write is its own step, so replays
    // reuse the recorded result instead of writing again, and it never throws:
    // a failed write must not fail the agent run.
    const writeSteps = async (
      build: (pathOf: (fileId: string) => string | undefined) => AgentStep[],
      withPaths: boolean,
      endedTurn?: number,
    ) => {
      try {
        const pathOf = withPaths
          ? buildPathIndex(
              await convex.query(api.system.getProjectFiles, {
                internalKey,
                projectId,
              }),
            )
          : () => undefined;
        await convex.mutation(api.system.upsertMessageSteps, {
          internalKey,
          messageId,
          steps: build(pathOf),
          ...(endedTurn === undefined ? {} : { endedTurn }),
        });
      } catch (error) {
        console.error("[agent-steps] failed to record steps", error);
      }
    };
    const recordSteps = (id: string, ...args: Parameters<typeof writeSteps>) => step.run(id, () => writeSteps(...args));

    // What the user added to this run (ADR 0020), each before the turn that
    // first read it. Rebuilt on a replay from the memoized turn starts.
    const steers: { before: number; sentAt: number; message: TextMessage }[] = [];
    /** Inside a step. A failed read must not fail the run: the next turn reads again from the last one it got. */
    const readSteers = async () => {
      try {
        return await convex.mutation(api.messageQueue.readSteers, {
          internalKey, messageId, images: runModel.acceptsImages,
          ...(steers.length ? { after: steers.at(-1)!.sentAt } : {}),
        });
      } catch (error) {
        console.error("[queue] failed to read what was added to the run", error);
        return [];
      }
    };
    /** What a swarm's helpers reported to this run (ADR 0027), kept apart: none of it is the user's word. */
    const reports: AddedTurnMessage[] = [];
    /** This run's turns with those messages in their places, the user's last. */
    const withSteers = (history: HistoryMessage[]) => withAddedMessages(history, [...reports, ...steers]);

    // Forced skills show in the run block as used, like a loadSkill call.
    if (forced.length > 0) {
      await recordSteps(
        "record-forced-skills",
        () =>
          forced.map(({ name }) => ({
            id: `forced-skill:${name}`,
            kind: "tool",
            tool: "loadSkill",
            targets: [name],
            status: "done",
            startedAt: Date.now(),
            endedAt: Date.now(),
          })),
        false,
      );
    }

    // Checkpoint (#43): the files as they are before the agent touches them,
    // so the run can be restored from the chat. Best effort: a failed snapshot
    // must not fail the run. A plan-mode run changes nothing to restore, and
    // neither does a bot that can only read.
    if (!planMode && mayWriteFiles(policy)) {
      await step.run("create-checkpoint", async () => {
        try {
          await convex.mutation(api.system.createProjectCheckpoint, {
            internalKey,
            projectId,
            messageId,
            label: policy ? policyRequest(policy, "") : message,
          });
        } catch (error) {
          console.error("[checkpoints] failed to snapshot project", error);
        }
      });
    }

    // Pictures are made on the user's own key, up to the limit they set there. Read once: a
    // run keeps its tools. Nonfatal, and nothing to make in a bot's or a plan-mode run.
    const imagesPerRun = policy || planMode ? 0 : await step.run("get-images-per-run", async () => {
      try {
        return await convex.query(api.aiProviders.getImagesPerRun, { internalKey, projectId });
      } catch (error) {
        console.error("[create-image] could not read the picture limit", error);
        return 0;
      }
    });

    // What the user can be told about later. Nobody asks a bot for that, and a plan does nothing.
    const waitKinds = policy || planMode ? null : await step.run("load-wait-kinds", async () => {
      try {
        return await convex.query(api.chatWaits.kinds, { internalKey, projectId }) ?? null;
      } catch (error) {
        console.error("[waits] could not read what can be waited for", error);
        return null;
      }
    });

    const registry = createRegistryCheck();
    const tools: Tool.Any[] = policyTools<Tool.Any>(policy, [
      createListFilesTool({ internalKey, projectId }),
      createReadFilesTool({ projectId, internalKey }),
      createSearchFilesTool({ projectId, internalKey }),
      createWriteFilesTool({ projectId, internalKey, messageId, registry }),
      createUpdateFileTool({ projectId, internalKey, messageId, registry }),
      createEditFileTool({ projectId, internalKey, messageId, registry }),
      createCreateFilesTool({ projectId, internalKey, messageId, registry }),
      createCreateFolderTool({ projectId, internalKey, messageId }),
      ...(app === "vite" ? [createScaffoldViteAppTool({ projectId, internalKey, messageId })] : []),
      ...(app === "expo" ? [createScaffoldExpoAppTool({ projectId, internalKey, messageId })] : []),
      createRenameFileTool({ projectId, internalKey, messageId }),
      createDeleteFilesTool({ projectId, internalKey, messageId }),
      createCheckBuildTool({
        projectId, internalKey, messageId, ownerId: mcpOwnerId, designKit, proofPoints, firstBuild: soloFirstBuild,
        // Only an app this run starts: an older one may hold a look asked for long ago. A picture or a
        // saved theme can ask for a colour without a word, so those runs are left alone.
        userWords: () => (starter === null && framework !== null) || imageUrls.length > 0 || projectTheme ? null : [
          projectGuidance, message, ...recentMessages.filter(({ role }) => role === "user").map(({ content }) => content),
          ...steers.map(({ message: { content } }) => typeof content === "string" ? content : content.map((part) => part.text).join("\n")),
        ].join("\n"),
      }),
      createTrySetupTool({ projectId, internalKey }),
      createScrapeUrlsTool(),
      ...(imagesPerRun ? [createCreateImageTool({ projectId, internalKey, messageId, limit: imagesPerRun })] : []),
      // Refs come only from MCP results, so the tool exists only alongside them.
      ...(mcpOwnerId && mcpTools.length > 0
        ? [createSetEnvVarFromRefTool({ projectId, ownerId: mcpOwnerId, messageId, internalKey })]
        : []),
      // A bot has nobody at the screen, and plan mode writes no code that would read it.
      ...(policy || planMode ? [] : [createRequestEnvVarTool({ projectId, messageId, internalKey, gate, askedBefore: goal?.askedEnvVars })]),
      ...(skills.length > 0 ? [createLoadSkillTool({ skills })] : []),
      ...(waitKinds && (waitKinds.publish || waitKinds.githubChecks || waitKinds.bots.length > 0)
        ? [createTellMeWhenTool({ internalKey, messageId, kinds: waitKinds })]
        : []),
      ...(policy?.handoffBots ? [createHandOffTool({ internalKey, messageId, bots: policy.handoffBots })] : []),
      ...mcpTools,
      ...swarm.tools,
      ...(todosOn ? [createUpdateTodosTool({ internalKey, messageId })] : []),
      ...(goal ? [createReportGoalTool({ internalKey, messageId })] : []),
      ...(leads ? createLeadTools({ internalKey, messageId }) : []),
    ], mcpTools).map(supervision.guard).map(swarm.guard).map(refuseCutOffCalls).map(decodeJsonArgs);

    // Plan-mode runs write nothing, so the gate never fires for them.
    const buildCheckGate = createBuildCheckGate();
    // Stops a run going in circles (#306), and hints when it repeats the error
    // the previous run got stuck on.
    const loopGuard = createLoopGuard(
      recentMessages
        .slice(0, recentMessages.findIndex((msg) => msg._id === messageId))
        .findLast((msg) => msg.role === "assistant" && !msg.aside)?.stuck?.signature,
    );

    const emptyReplies = createEmptyReplies();

    // Set when a reply hit the output limit before any tool call (#493); its
    // cut-off tool calls are refused by `refuseCutOffCalls` instead.
    let cutOffNote = false;
    let cutOffRetries = 0;
    const takeCutOffNote = () => {
      const note = cutOffNote ? OUTPUT_LIMIT_NOTE : undefined;
      cutOffNote = false;
      return note;
    };

    // Re-validated at run start and by resolveRunModel: the event is the boundary this function
    // trusts, and anything holding the event key can send one.
    // The base prompt is the same for every run on the same framework, so runs share its cache.
    const uncachedModel = runModel.coding(0.3);
    const cachedModel = withPromptCache(uncachedModel, basePrompt);
    // Outermost, so a relayed call is priced like a direct one.
    const seen = (model: typeof cachedModel) => withRequestSeen(model, (body) => {
      // The first call finds the shared start of the prompt cached: the tools, then the base prompt.
      if (cachedModel !== uncachedModel && usageRecords === 0) cachedTokens = textTokens([body.tools, basePrompt]);
      modelRequest = { body, pricing: runModel.metering.coding };
    });
    const codingModel = seen(cachedModel);
    // The run's own turns may be streamed, never on a user's key. Title, repair and workers never are.
    const relayUrl = chatRelayUrl();
    const relay = relayUrl && runModel.platformProvider
      ? createRelayTurns({ relayUrl, internalKey, messageId, provider: runModel.platformProvider, attempt, maxAttempts })
      : undefined;
    const turnModel = relay ? seen(relay.model(cachedModel)) : codingModel;

    // Create the coding agent with file tools
    const agentOptions: Parameters<typeof createAgent>[0] = {
      name: "codenaya",
      description: "An expert AI coding assistant",
      system: systemPrompt,
      model: turnModel,
      // Plan mode is enforced here, not just asked for in the prompt.
      tools: planMode
        ? tools.filter((tool) => PLAN_MODE_TOOLS.has(tool.name) || (leads && LEAD_TOOLS.has(tool.name)))
        : tools,
      lifecycle: {
        onStart: async ({ agent, prompt, history, network }) => {
          const turn = network?.state.results.length ?? 0;
          relay?.startTurn(turn);
          // The turn before may have ended in words and been sent back: they stay in the chat too.
          const before = network?.state.results.at(-1);
          const sentBack = (pathOf?: (fileId: string) => string | undefined) =>
            before && saidTurn !== turn - 1 ? wordsSentBack(before, turn - 1, Date.now(), pathOf) : [];
          const hasWords = sentBack().length > 0;
          // Progress is otherwise recorded only after a turn, so a long turn
          // would read as a stall (#493).
          const added = await step.run("record-turn-start", async () => {
            await writeSteps(
              (pathOf) => [...sentBack(pathOf), turnHeartbeat(Date.now())],
              hasWords,
              hasWords ? turn - 1 : undefined,
            );
            // Nobody writes in a bot's chat. The last turn has no tools to act on it: what comes then starts the next run.
            return policy || aside || agent.name === SUMMARY_AGENT_NAME ? [] : await readSteers();
          });
          const turns = history ?? [];
          const news = await swarm.helpers?.readNews(turn, network?.state.results ?? []);
          if (news) reports.push({ before: turns.length, message: { type: "text", role: "user", content: news } });
          // Null in a run whose turn started before there were any.
          for (const { content, imageUrls = [], elements, sentAt } of added ?? []) {
            const text = withMentionNote(withSelectedElements(content.trim() || IMAGE_ONLY_PROMPT, elements), content);
            const [message] = withImageParts([{ type: "text", role: "user", content: `${STEER_NOTE}\n\n${text}` }], imageUrls);
            steers.push({ before: turns.length, sentAt, message: message as TextMessage });
          }
          const trimmed = trimFileHistory([...earlierTurns, ...withSteers(turns)]);
          const { stuck } = loopGuard;
          const summaryNote = creditStopped ? limitTexts().note : stuck ? stuckNote(stuck) : STEP_BUDGET_NOTE;
          const nudge =
            agent.name === SUMMARY_AGENT_NAME
              ? summaryNote
              : agent.name === SWARM_DELEGATE_AGENT_NAME
                ? SWARM_DELEGATE_NUDGE
                : takeCutOffNote() ?? buildCheckGate.takeNudge() ?? loopGuard.takeHint();
          if (nudge === BUILD_REPAIR_NUDGE) {
            const attempt = buildCheckGate.repairs;
            await recordSteps("record-build-repair", () => [{
              id: `build-repair-${attempt}`,
              kind: "thinking" as const,
              text: `The build check failed, so the agent is fixing it (attempt ${attempt}).`,
              status: "done" as const,
              startedAt: Date.now(),
            }], false);
          }
          // AgentKit sends prompt ([system, request]) before history (this
          // run's turns), so earlier conversation turns go between the two.
          // Relies on network calls using maxIter: 0; direct agent.run with maxIter > 1 would prepend history each pass.
          const [system, ...current] = withImageParts(prompt, imageUrls);
          return {
            prompt: [system, ...trimmed.slice(0, earlierTurns.length), ...current],
            history: [
              ...trimmed.slice(earlierTurns.length),
              ...(nudge ? [{ type: "text" as const, role: "user" as const, content: nudge }] : []),
            ],
            stop: false,
          };
        },
        onResponse: async ({ agent, result, network }) => {
          renameInvalidCalls(result.output, [...agent.tools.keys(), ...admittedMcpNames]);
          decodeToolCalls(result.output);
          await recordUsage(result.raw, runModel.metering.coding);
          // The last step must not write without a build check left to run;
          // this holds when a provider ignores tool_choice "none".
          if (agent.name === SUMMARY_AGENT_NAME) {
            result.output = result.output.filter((m) => m.type !== "tool_call");
          }
          // Nothing back from the forced turn has its own limit, and then the run builds solo.
          if (agent.name !== SWARM_DELEGATE_AGENT_NAME || result.output.length > 0) emptyReplies.count(result);
          const calls = result.output.flatMap((m) =>
            m.type === "tool_call" ? m.tools : [],
          );
          const turn = network?.state.results.length ?? 0;
          const cutOff = hitOutputLimit(result.raw);
          // Inngest's logger skips replays, so each cut-off reply logs once.
          if (cutOff) logger.warn("[agent] reply hit the output limit", { messageId, calls: calls.length });
          const stepsOf = (pathOf?: (fileId: string) => string | undefined) =>
            stepsFromResponse(result, turn, Date.now(), pathOf);
          if (calls.length === 0) {
            if (cutOff) cutOffNote = true;
            // A run routed back by the build-check gate has two final turns.
            if (stepsOf().length > 0) await recordSteps("record-final-thinking", () => stepsOf(), false);
            return result;
          }
          await recordSteps("record-agent-steps", stepsOf, true, turn);
          // After recording, so the run block still names the files it tried.
          if (cutOff) markCutOffCalls(result.output);
          return result;
        },
        onFinish: async ({ result }) => {
          if (result.toolCalls.length === 0) {
            return result;
          }
          // Targets are left out so the merge keeps the ones recorded before
          // the call ran (a renamed or deleted file no longer resolves). Ids in
          // error messages resolve to paths where the file still exists (#219);
          // the path index is only read when a call failed.
          await recordSteps("finish-agent-steps", (pathOf) => {
            const endedAt = Date.now();
            return result.toolCalls.filter(({ tool }) => tool.name !== TODO_TOOL).map(({ tool, content }) => {
              const error = toolResultError(content, pathOf);
              const label = !error && tool.name === "checkBuild" ? buildCheckLabel(content) : undefined;
              const checks = tool.name === "checkBuild" ? buildCheckScope((content as { data?: unknown } | null)?.data) : undefined;
              const recipeIds = toolResultRecipeIds(content);
              return {
                id: tool.id,
                kind: "tool" as const,
                tool: tool.name,
                status: error ? ("error" as const) : ("done" as const),
                ...(error ? { error } : {}),
                ...(label ? { text: label } : {}),
                ...(checks ? { checks } : {}),
                ...(recipeIds.length > 0 ? { recipeIds } : {}),
                startedAt: endedAt,
                endedAt,
              };
            });
          }, result.toolCalls.some(({ content }) => toolResultError(content) !== undefined));
          return result;
        },
      },
    };
    const codingAgent = refuseUnknownTools(createAgent(agentOptions), admittedMcpNames);
    // The run's last step: the same agent with tools off, so it ends with a summary.
    const summaryAgent = createAgent({
      ...agentOptions,
      name: SUMMARY_AGENT_NAME,
      model: withoutToolCalls(turnModel),
    });
    // Swarm mode's forced turn: the same agent, made to call delegateTasks.
    const delegateAgent = swarm.catchDelegation(refuseUnknownTools(createAgent({
      ...agentOptions,
      name: SWARM_DELEGATE_AGENT_NAME,
      model: forceToolCall(turnModel, "delegateTasks"),
    }), admittedMcpNames));

    // The turn whose words are in the chat before the next one starts.
    let saidTurn = -1;
    /** Shows what the last turn said, then waits for the helpers without a model call (ADR 0027). */
    const restForHelpers = async (helpers: SwarmHelpers, results: AgentResult[], untilAllReported: boolean) => {
      const turn = results.length - 1;
      const words = (pathOf?: (fileId: string) => string | undefined) => wordsSentBack(results[turn], turn, Date.now(), pathOf);
      if (words().length > 0) {
        await recordSteps("record-words", words, true, turn);
        saidTurn = turn;
      }
      await helpers.rest({ untilAllReported, images: runModel.acceptsImages, ...(steers.length ? { after: steers.at(-1)!.sentAt } : {}) });
    };

    const network = createNetwork({
      name: "codenaya-network",
      agents: [codingAgent, summaryAgent, delegateAgent],
      maxIter: MAX_AGENT_STEPS,
      router: async ({ network, callCount }) => {
        const { results } = network.state;
        const lastResult = results.at(-1);
        const hasTextResponse = lastResult?.output.some(
          (m) => m.type === "text" && m.role === "assistant"
        );
        const hasToolCalls = lastResult?.output.some(
          (m) => m.type === "tool_call"
        );

        if (lastResult?.agentName === SUMMARY_AGENT_NAME) return undefined;
        const { helpers } = swarm;
        if (helpers?.running()) {
          const over = outOfCredits() || callCount >= swarm.maxSteps() - 1 || gate.steps() >= MAX_RUN_INNGEST_STEPS
            || emptyReplies.gaveUp || Boolean(hasToolCalls && loopGuard.check(results));
          // Told once that it is too early, it tried again: asking on would only cost.
          const insists = results.slice(-2).every(({ toolCalls }) => toolCalls.length > 0 && toolCalls.every(({ content }) => isTooEarly(content)));
          // A turn that only talked is over. One that said nothing gets one more try, as in any run.
          // It told the user while it wrote to a helper: nothing is left to say.
          const wroteToHelpers = hasTextResponse && lastResult!.toolCalls.every(({ tool, content }) => HELPER_TOOLS.has(tool.name) && !toolResultError(content));
          if (!over && !insists && !wroteToHelpers && (hasToolCalls || !hasTextResponse)) return codingAgent;
          await restForHelpers(helpers, results, over);
          if (outOfCredits()) creditStopped = true;
          if (emptyReplies.gaveUp) return undefined;
          return over || creditStopped ? summaryAgent : codingAgent;
        }
        if (outOfCredits()) {
          creditStopped = true;
          return hasTextResponse && !hasToolCalls ? undefined : summaryAgent;
        }

        // callCount, not results: seeded history would count as steps.
        const maxSteps = swarm.maxSteps();
        const lastStep = callCount >= maxSteps - 1 || gate.steps() >= MAX_RUN_INNGEST_STEPS;

        // A stuck run has had its summary turn.
        if (loopGuard.stuck) return undefined;

        // Before the cut-off retries: they would ask a third time.
        if (emptyReplies.gaveUp) return undefined;

        // A reply cut off before any tool call is unfinished even when it has
        // text: give it another turn with the note, a bounded number of times.
        if (cutOffNote && !lastStep && cutOffRetries < MAX_CUT_OFF_RETRIES) {
          cutOffRetries += 1;
          return codingAgent;
        }

        // A split swarm run delegates once its foundation is written (see swarmRun).
        if (!lastStep && !supervision.stopped() && swarm.forceDelegation(results, callCount)) return delegateAgent;

        // Stop routing to this agent if there's a final text response without
        // tool calls, unless files changed since the last passing build check
        // and there are steps left for it.
        if (hasTextResponse && !hasToolCalls) {
          return !lastStep && !supervision.stopped() && buildCheckGate.shouldContinue(results)
            ? codingAgent
            : undefined;
        }
        if (lastStep || loopGuard.check(results)) return summaryAgent;
        // Keep the last turns for checking and fixing the build, not more writes.
        if (!supervision.stopped() && (
          callCount >= maxSteps - 1 - BUILD_CHECK_RESERVE_STEPS ||
          gate.steps() >= MAX_RUN_INNGEST_STEPS - BUILD_CHECK_RESERVE_INNGEST_STEPS
        )) buildCheckGate.reserve(results);
        return codingAgent;
      }
    });

    // Its own function, so that no turn waits for it (#338).
    if (conversation.title === DEFAULT_CONVERSATION_TITLE && !aside) {
      await step.run("request-title", () => requestTitle({ messageId, conversationId, projectId, model: choiceOf(model), request }));
    }
    // Every way out of the run flushes usage once: a failed last record has no
    // later one to catch it up. A cancelled run stops between steps; its
    // per-inference records are its flush.
    const settleRun = async (id: string) => {
      if (usageRecords > 0 || usage.inputTokens > 0) {
        await sendUsage(id);
      }
    };

    // Run the agent
    let result;
    try {
      // Only here: in `request` the note would count toward splitting a swarm request.
      const asking = withMentionNote(request, message);
      const runNetwork = () => network.run([asking, starterNote, goal && goalNote(goal)].filter(Boolean).join("\n\n"));
      result = await gate.run(() => relay ? relay.run(runNetwork) : runNetwork(), callOf);
    } catch (error) {
      // Not an ending: Inngest retries from here, and onFailure closes the message if that runs out.
      if (error instanceof AccessUnconfirmedError) throw error;
      await settleRun("record-usage-on-error");
      if (gate.replyEnded()) return await unsuccessful();
      const content = gate.refusal() ?? (!runKey && isPlatformKeyRefusal(error) ? AI_NOT_CONFIGURED_MESSAGE : undefined);
      if (content) {
        const reply = usageRecords === 0 ? refusedAtStart(content) : refusedRunReply(content);
        await step.run("inference-refused", () => convex.mutation(api.system.updateMessageContent, {
          internalKey, messageId, content: reply, outcome: "error", ending: refusalEnding(content),
        }));
        return await unsuccessful();
      }
      const planFailure = runKey?.provider === CHATGPT_PROVIDER ? planFailureOf(error) : undefined;
      if (runKey && planFailure) return await endRunOnPlanFailure(runKey, planFailure);
      if (isRelayFailure(error)) throw new NonRetriableError(error.message);
      return await endRunOnKeyRejection(error);
    }

    // Extract the assistant's text response from the last agent result
    const lastResult = result.state.results.at(-1);
    const textMessage = lastResult?.output.find(
      (m) => m.type === "text" && m.role === "assistant"
    );

    const { stuck } = loopGuard;
    // A run at its limit ends as that, which is no failure of a bot.
    const noAnswer = emptyReplies.gaveUp && !creditStopped && !outOfCredits();
    let assistantResponse = stuck ? STUCK_FALLBACK_REPLY : noAnswer ? NO_ANSWER_MESSAGE : DEFAULT_REPLY_MESSAGE;

    if (textMessage?.type === "text") {
      assistantResponse =
        typeof textMessage.content === "string"
          ? textMessage.content
          : textMessage.content.map((c) => c.text).join("");
    }

    // Changes that ended on a failed or missing check get a repair here, before
    // the run completes, so it needs no open tab. Its model calls are metered
    // like the run's; cancelling the run stops it between steps.
    const repairNeeded = !stuck && !noAnswer && !supervision.stopped() && mayRepairBuild(policy) && needsBuildRepair(result.state.results);
    if (repairNeeded && outOfCredits()) creditStopped = true;
    const repairBudget = new AbortController();
    // The repair sees only the errors and the files they name, not the chat,
    // so the utility (title) model runs it, and the run's model takes over if
    // that fails. When the utility model is the run's model, there is no fallback.
    const modelName = (model: typeof codingModel) => ((model.options ?? {}) as { model?: string }).model;
    const utility = repairNeeded ? runModel.title(0.3) : undefined;
    const cheapRepair = utility && modelName(utility) !== modelName(codingModel) ? withRequestSeen(utility, (body) => {
      modelRequest = { body, pricing: runModel.metering.title };
    }) : undefined;
    const repair = repairNeeded && !outOfCredits()
      ? await gate.run(() => repairBuild({
          messageId,
          projectId,
          internalKey,
          runId,
          ...(cheapRepair ? { model: cheapRepair, fallbackModel: codingModel } : { model: codingModel }),
          step: (id, fn) => step.run(id, fn),
          signal: AbortSignal.any([repairBudget.signal, gate.signal]),
          supervised: supervision.active,
          onResponse: async (raw, onFallback) => {
            await recordUsage(raw, cheapRepair && !onFallback ? runModel.metering.title : runModel.metering.coding);
            if (outOfCredits()) {
              creditStopped = true;
              repairBudget.abort();
            }
          },
          recordSteps: async (build) => {
            await recordSteps("record-repair-steps", build, false);
          },
        }), callOf)
      : null;

    await settleRun("record-usage-final");
    if (gate.replyEnded()) return await unsuccessful();

    // Changes that did not end on a verified build are not a working build.
    const noteBefore = unverifiedBuildNote(result.state.results);
    const { verified, note: buildNote, leftOut } = repair
      ? repairOutcome(repair, noteBefore)
      : { verified: !noteBefore, note: noteBefore, leftOut: undefined };

    // The first run that wrote files and verified its build ends a seeded
    // project's first build (#338). Before the message completes, so the
    // client sees the flag cleared by the time the run is no longer active.
    // The run that ends it gets the one-time publish / export card (#341).
    const firstBuild =
      !policy &&
      verified &&
      wroteFiles(result.state.results) &&
      (await step.run("complete-first-build", () =>
        convex.mutation(api.projects.completeFirstBuild, { internalKey, projectId }),
      ));

    // Follow-up chips (#256) come out of the reply; the raw block is never shown.
    // The credits note goes on after the split: a reply cut off inside an
    // unclosed block must not swallow it.
    const { content: modelReply, suggestions } = splitSuggestions(assistantResponse);
    // A refused repair leaves the build unverified; the reply says why.
    const limitReached = creditStopped || outOfCredits();
    const refusal = limitReached || verified ? undefined : gate.refusal();
    const stopNote = limitReached ? limitTexts().reply : refusal;
    const content = [modelReply, stopNote].filter(Boolean).join("\n\n");
    // Said by us, so a summary can't call the work done over a point that failed.
    const pointsNote = proofPoints.length === 0 ? undefined : await step.run("note-proof-points", async () => {
      try {
        const points = await convex.query(api.proofPoints.standing, { internalKey, messageId });
        // An answer that changed nothing and checked nothing has nothing to say about them.
        const isDue = mayHaveWritten(result.state.results) || points.some(({ status }) => status !== "unchecked");
        return (isDue && proofNote(points)) || null;
      } catch (error) {
        console.error("[process-message] could not read what came of the points", error);
        return null;
      }
    });
    const reply = [content || DEFAULT_REPLY_MESSAGE, pointsNote].filter(Boolean).join("\n\n");
    // Only says why, what most needs doing first. A stuck run has its own card.
    const buildEnding = verified ? undefined : buildNote === BUILD_FAILED_NOTE ? "build_failed" : "build_unverified";
    const ending: RunEnding | undefined = stuck ? undefined
      : noAnswer ? "error"
      : limitReached ? (stoppedByCap() || goalLimited || leadLimited ? "run_limit" : "credits")
      : refusal ? refusalEnding(refusal)
      : lastResult?.agentName === SUMMARY_AGENT_NAME ? "step_limit"
      : hitOutputLimit(lastResult?.raw) ? "cut_off"
      : buildEnding;

    // Update the assistant message with the response (this also sets status to completed)
    const messagesWait = await step.run("update-assistant-message", async () => {
      return await convex.mutation(api.system.updateMessageContent, {
        internalKey,
        messageId,
        content: buildNote && !stuck && !noAnswer ? [reply, leftOut, buildNote].filter(Boolean).join("\n\n") : reply,
        // A bot's failures switch it off, so only a build that really failed is one, or a model that gave no answer.
        ...(stuck ? { stuck } : !noAnswer && (verified || creditStopped || (policy && buildNote !== BUILD_FAILED_NOTE)) ? {} : { outcome: "error" as const }),
        ...(suggestions.length ? { suggestions } : {}),
        ...(firstBuild ? { firstBuild: true } : {}),
        // A loop ended the run before its summary reached the limit, so that stays a failure.
        ...(limitReached && !stuck ? { stoppedByLimit: true as const } : {}),
        // Without it the goal stops: the next round would meet a silent model or a refused repair again, or ask again after a no.
        ...(goal && !noAnswer && !supervision.stopped() && (limitReached || !stopNote) ? { goalRound: { wroteFiles: wroteFiles(result.state.results), verified, buildFailed: !verified && buildNote === BUILD_FAILED_NOTE } } : {}),
        // Nobody could check the build, which is no reason to hold what waits (ADR 0020).
        ...(!verified && !stuck && !noAnswer && !stopNote && buildNote !== BUILD_FAILED_NOTE ? { buildUnchecked: true as const } : {}),
        ...(ending ? { ending } : {}),
      })
    });
    if (verified && wroteFiles(result.state.results)) await startComparison({ internalKey, messageId, step });
    if (policy?.handoffBots) await startHandoff({ internalKey, messageId, step });
    // Null in a run that ended before there was a queue.
    if (messagesWait === true) await startNextQueued({ internalKey, projectId, step });

    return { success: true, messageId, conversationId };
  }
);
