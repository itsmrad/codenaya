import { createAgent, createNetwork } from "@inngest/agent-kit";
import { NonRetriableError } from "inngest";

import { localCandidates, RESOLVE_SUFFIXES } from "@/features/sandbox-preview/utils/missing-references";
import { projectChecks } from "@/features/sandbox-preview/utils/project-checks";
import { INNGEST_PLAN_CONCURRENCY_LIMIT, inngest } from "@/inngest/client";
import { convex } from "@/lib/convex-client";
import { getAppError } from "@/lib/convex-error";
import { ModelChoiceError, ProviderKeyError, resolveRunModel } from "@/features/ai-providers/server/resolve-run-model";
import { InferenceGateMiddleware, createInferenceGate } from "@/features/ai-providers/server/inference-gate";
import { withoutToolCalls, withPromptCache, withRequestSeen } from "@/features/ai-providers/server/agentkit-model";
import { type TokenUsage, costUsd, creditLimitsEnforced, creditsForCost, estimateCall, textTokens, usageOfResponse } from "@/features/billing/credits";
import { readBuildFiles } from "@/features/projects/server/read-build-files";
import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import type { AgentModelChoice } from "../agent-models";
import { type AgentStep, buildPathIndex, runWrittenPaths, stepsFromResponse, stepsFromToolResults, turnHeartbeat } from "../agent-steps";
import {
  FOUNDATION_PLACEHOLDER_MAX_CHARS, isFoundationPath, ownsPath,
  CHILD_WORKER_TIMEOUT_MS, MAX_SUBORCH_USD, MAX_SWARM_AGENTS, MAX_SWARM_DEPTH, MAX_WORKER_USD,
  SUBORCH_MAX_STEPS, SUBORCH_TIMEOUT_MS, WORKER_MAX_STEPS, WORKER_TIMEOUT_MS,
} from "../swarm";
import { selfCheckStep, selfCheckWorker } from "../swarm-sandbox";
import { CODING_AGENT_PROMPT_NO_SCAFFOLD, FROM_ORCHESTRATOR_NOTE, OUT_OF_CREDITS_NOTE, OUT_OF_CREDITS_REPLY, STEP_BUDGET_NOTE, SWARM_ASK_NOTE, SWARM_MESSAGE_NOTE, SWARM_SUBORCH_NOTE, SWARM_WORKER_NOTE } from "./constants";
import { directionSection } from "../design-style";
import { wakeSwarm } from "../server/swarm-news";
import { NO_ANSWER_MESSAGE } from "../failed-run-reply";
import { splitSuggestions } from "../suggestions";
import { createRunCap } from "./lib/run-cap";
import { runCreditLimit as readCreditLimit } from "./lib/run-credit-limit";
import { type AddedTurnMessage, withAddedMessages } from "./lib/added-messages";
import { createEmptyReplies } from "./lib/empty-reply";
import { decodeJsonArgs, decodeToolCalls } from "./lib/json-args";
import { guardOwnedPaths } from "./lib/ownership-guard";
import { hitOutputLimit, markCutOffCalls, refuseCutOffCalls } from "./lib/output-limit";
import { SUPERVISED_WORKER_NOTE } from "./lib/supervise";
import { trimFileHistory } from "./lib/trim-file-history";
import { refuseUnknownTools, renameInvalidCalls } from "./lib/unknown-tools";
import { createAskUserTool, WORK_AFTER_ANSWER_MS } from "./tools/ask-user-helper";
import { createDelegateTasksTool } from "./tools/delegate-tasks";
import { createDeleteFilesTool } from "./tools/delete-files";
import { createEditFileTool } from "./tools/edit-file";
import { createMessageOrchestratorTool } from "./tools/helper-messages";
import { createListFilesTool } from "./tools/list-files";
import { buildProjectTreePromptSection, getProjectFiles } from "./tools/paths";
import { createRegistryCheck } from "./tools/post-write-checks";
import { createReadFilesTool } from "./tools/read-files";
import { createSearchFilesTool } from "./tools/search-files";
import { createWriteFilesTool } from "./tools/write-files";

/** Ids only (ADR 0002): the brief and owned paths are read from the task row. */
export interface SwarmWorkerEvent {
  parentMessageId: Id<"messages">;
  agentTaskId: Id<"agentTasks">;
  parentAgentTaskId?: Id<"agentTasks">;
  projectId: Id<"projects">;
  ownerId: string;
  model: AgentModelChoice;
  planOverview: string;
  /** The orchestrator's design direction; absent on events queued before it was asked for. */
  design?: string;
  /** Other tasks in this plan; absent on events queued before static ownership checks. */
  siblingOwnedPaths?: string[];
  /** The user's request (already capped), context only: the worker builds just its task. */
  originalPrompt?: string;
  /** The project's instruction sections, already capped and marked; absent when there are none. */
  projectGuidance?: string;
  /** The owner is asked before files are deleted, which only the orchestrator can do: this task can't delete. */
  supervised?: boolean;
  /** The most credits the whole run may use, this task and its siblings included; absent without a limit. */
  runCreditLimit?: number;
  /** 1 for the orchestrator's tasks (the default), 2 for a sub-orchestrator's. */
  depth?: number;
}

export interface SwarmWorkerResult {
  status: "done" | "unfinished" | "error";
  summary: string;
  writtenPaths: string[];
  /** The optional sandbox self-check's outcome: never "verified" (swarm-sandbox.ts). */
  selfCheck?: string;
}

const SUMMARY_AGENT_NAME = "codenaya-summary";

/** At most one parent heartbeat write per worker this often; far under STALLED_RUN_MS. */
export const WORKER_HEARTBEAT_MS = 20_000;
// Per task, across this instance's requests (a closure resets every request).
// ponytail: a cold instance beats once more; the write is idempotent.
const lastHeartbeat = new Map<string, number>();

/** Inside the step that ends a task, so its report is stored before the main agent is told (ADR 0027). A sub-orchestrator awaits its workers. */
const tellMainAgent = ({ depth = 1, parentMessageId }: SwarmWorkerEvent) => depth === 1 ? wakeSwarm(parentMessageId) : undefined;

/**
 * One swarm task on its own model and step budget, started by the orchestrator
 * with an event, or by a sub-orchestrator with `step.invoke`. Writes only the task's owned paths and runs no build:
 * the orchestrator integrates and checks the whole tree afterwards.
 */
export const swarmWorker = inngest.createFunction(
  {
    id: "swarm-worker",
    middleware: [InferenceGateMiddleware],
    // Room for every agent of processMessage's 2 runs per owner: step.invoke's timeout counts queue time.
    // The limit counts executing steps, and a sub-orchestrator waiting on step.invoke holds none.
    // shortcut: capped at the plan limit, so extra workers queue; raise it with the Inngest plan.
    concurrency: [{ key: "event.data.ownerId", limit: Math.min(2 * MAX_SWARM_AGENTS, INNGEST_PLAN_CONCURRENCY_LIMIT) }],
    // `event` is this run's trigger, `async` the cancel event. A cancel skips
    // onFailure; the board shows the task cancelled from its parent message.
    // `agent-task/cancel`: the orchestrator stops a worker that ran out of time.
    cancelOn: [
      { event: "message/cancel", if: "event.data.parentMessageId == async.data.messageId" },
      // One entry per event: the task itself, or a depth-2 child of that sub-orchestrator.
      {
        event: "agent-task/cancel",
        if: "event.data.agentTaskId == async.data.agentTaskId || event.data.parentAgentTaskId == async.data.agentTaskId",
      },
    ],
    triggers: [{ event: "agent-task/run" }],
    onFailure: async ({ event, step }) => {
      const task = event.data.event.data as SwarmWorkerEvent;
      const internalKey = process.env.CODENAYA_CONVEX_INTERNAL_KEY;
      if (!internalKey) return;
      await step.run("fail-worker", async () => {
        await convex.mutation(api.agentTasks.finishTask, {
          internalKey, agentTaskId: task.agentTaskId, status: "error", error: "The worker could not finish this task.",
        });
        await tellMainAgent(task);
      });
    },
  },
  async ({ event, step, runId, attempt, maxAttempts = Infinity }): Promise<SwarmWorkerResult> => {
    const { parentMessageId, agentTaskId, projectId, ownerId, model, planOverview, design, siblingOwnedPaths, originalPrompt, projectGuidance = "", supervised, runCreditLimit, depth = 1 } = event.data as SwarmWorkerEvent;
    const internalKey = process.env.CODENAYA_CONVEX_INTERNAL_KEY;
    if (!internalKey) throw new NonRetriableError("CODENAYA_CONVEX_INTERNAL_KEY is not configured");

    let startedNow = false;
    const task = await step.run("start-worker", async () => {
      startedNow = true;
      try {
        return await convex.mutation(api.agentTasks.startTask, { internalKey, agentTaskId, parentMessageId, projectId });
      } catch (error) {
        // The row was deleted (a project cascade): nothing left to work for.
        if (getAppError(error)?.code === "NOT_FOUND") return null;
        throw error;
      }
    });
    if (!task) return { status: "error", summary: "The task no longer exists.", writtenPaths: [] };

    const admission = creditLimitsEnforced() ? await convex.mutation(api.credits.workerAdmission, {
      internalKey, messageId: parentMessageId, projectId, agentTaskId, runId,
      legacyStarted: !startedNow && task.status === "running",
    }) : null;
    if (admission?.legacyResult) {
      // A new execution cannot manufacture either cached step. Never resolve a model on this path.
      await step.run("finish-worker", () => { throw new NonRetriableError("The legacy worker has no saved finish result."); });
      const { summary, steps, selfCheck } = admission.legacyResult;
      // Repair targets come from persisted filesChanged even if later sandbox sync/verification failed.
      const repairedPaths = steps.filter(step => step.id.startsWith("self-check:") && step.kind === "tool" &&
        step.tool === "editFile" && step.status === "error").flatMap(step => step.targets ?? []);
      return { status: summary.startsWith("Unfinished (step or cost cap):") || summary.startsWith(OUT_OF_CREDITS_REPLY) ? "unfinished" : "done",
        summary, writtenPaths: [...new Set([...runWrittenPaths(steps), ...repairedPaths])], ...(selfCheck ? { selfCheck } : {}) };
    }
    if ((admission && !admission.allowed) || (!admission && (task.status === "done" || task.status === "error"))) {
      // Stopped before it began: it holds no files.
      await step.run("confirm-stop", async () => {
        await convex.mutation(api.agentTasks.confirmStop, { internalKey, agentTaskId });
        await tellMainAgent(event.data as SwarmWorkerEvent);
      });
      return { status: "error", summary: "The swarm or task has ended.", writtenPaths: [] };
    }
    // Model closures can hold decrypted BYOK keys: resolve in the body, never in a step.
    // The task's own model, picked when it was created: a later plan or default change can't swap it.
    const runModel = await resolveRunModel({ internalKey, projectId, choice: { ...(admission?.runModel ?? model), effort: model.effort } }, [task.modelId])
      .catch((error: unknown) => {
        // A refused model or key is final: a retry would get the same answer.
        if (error instanceof ModelChoiceError || error instanceof ProviderKeyError) {
          throw new NonRetriableError(error.message, { cause: error });
        }
        throw error;
      });
    const gate = createInferenceGate({ internalKey, projectId, messageId: parentMessageId, agentTaskId, source: runModel.metering.source,
      keyRefused: attempt > 0 ? runModel.keyRefused : undefined, lastTry: attempt + 1 >= maxAttempts });
    // Keep the old step ID for replay; admitted workers inherit their parent’s continuation.
    const creditLimit = await step.run("get-worker-credit-limit", () =>
      readCreditLimit(internalKey, projectId, runModel.metering.source));
    const runCap = createRunCap({ internalKey, messageId: parentMessageId, source: runModel.metering.source, limit: runCreditLimit });
    if (runCap.limit) runCap.note(await step.run("read-run-credits", runCap.read));
    if (runCap.reached()) {
      const summary = `Unfinished: ${runCap.texts.reply}`;
      await step.run("finish-worker", async () => {
        await convex.mutation(api.agentTasks.finishTask, { internalKey, agentTaskId, status: "done", summary, writtenPaths: [], unfinished: true });
        await tellMainAgent(event.data as SwarmWorkerEvent);
      });
      return { status: "unfinished", summary, writtenPaths: [] };
    }
    const capReached = () => runCap.reached(creditsForCost(usage.costUsd));
    const outOfCredits = () => capReached() ||
      (!admission?.continuation && creditLimit !== null && creditsForCost(usage.costUsd) >= creditLimit);
    let creditStopped = false;
    if (runModel.checkKey) {
      const { rejected } = await step.run("check-worker-key", runModel.checkKey);
      if (rejected) throw new NonRetriableError("The worker's AI provider key was rejected");
    }
    const tree = await step.run("worker-project-tree", async () =>
      buildProjectTreePromptSection(await getProjectFiles(internalKey, projectId)));

    const recorded = new Map<string, AgentStep>();
    /** Beats the parent's heartbeat (throttled), so the stalled-run reaper sees the orchestrator alive. */
    const beat = async () => {
      const now = Date.now();
      if (now - (lastHeartbeat.get(agentTaskId) ?? 0) < WORKER_HEARTBEAT_MS) return;
      lastHeartbeat.set(agentTaskId, now);
      await convex.mutation(api.system.upsertMessageSteps, {
        internalKey, messageId: parentMessageId, steps: [turnHeartbeat(now)],
      });
    };
    const recordSteps = async (id: string, steps: AgentStep[]) => {
      for (const row of steps) recorded.set(row.id, { ...recorded.get(row.id), ...row });
      await step.run(id, async () => {
        if (steps.length) await convex.mutation(api.agentTasks.upsertTaskSteps, { internalKey, agentTaskId, steps });
        await beat();
      });
    };
    /** What the main agent wrote to this helper, in the places where its turns read it (ADR 0028). */
    const notes: AddedTurnMessage[] = [];

    // Running totals, rebuilt on replay, as in processMessage (ADR 0011).
    const usage: Required<Omit<TokenUsage, "fullPriceCacheTokens">> & TokenUsage & { costUsd: number } =
      { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, costUsd: 0 };
    let turn = 0;
    let cutOff = false;
    let unfinished = false;
    const emptyReplies = createEmptyReplies();
    let staticChecked = false;
    let staticFixNote = "";
    let repairNeeds = "";
    const options = { internalKey, projectId, messageId: parentMessageId, registry: createRegistryCheck() };
    const subOrchestrator = task.role === "sub-orchestrator" && depth < MAX_SWARM_DEPTH;
    // Shared by every worker of the run, so they share its cache; the task line goes after it.
    const sharedSystem = [CODING_AGENT_PROMPT_NO_SCAFFOLD, (subOrchestrator ? SWARM_SUBORCH_NOTE : SWARM_WORKER_NOTE) + SWARM_ASK_NOTE + (depth === 1 ? SWARM_MESSAGE_NOTE : "") + (supervised ? SUPERVISED_WORKER_NOTE : "") + projectGuidance, tree, planOverview, directionSection(design),
      ...(originalPrompt ? [`## The user's original request (context, build only your task)\n${originalPrompt}`] : []), ""].join("\n\n");
    const uncachedModel = runModel.coding(0.3);
    const cachedModel = withPromptCache(uncachedModel, sharedSystem);
    // As in processMessage: what a call costs if the user stops it.
    let requestBody: unknown;
    let cachedTokens = 0;
    const codingModel = withRequestSeen(cachedModel, (body) => {
      if (cachedModel !== uncachedModel && usage.inputTokens === 0) cachedTokens = textTokens([body.tools, sharedSystem]);
      requestBody = body;
    });
    const callOf = () => runModel.metering.coding && {
      source: runModel.metering.source, modelId: runModel.codingModel.id, model: runModel.codingModel.label,
      before: { ...usage }, ...estimateCall(requestBody, runModel.metering.coding, cachedTokens),
    };
    const maxSteps = subOrchestrator ? SUBORCH_MAX_STEPS : WORKER_MAX_STEPS;
    const maxUsd = subOrchestrator ? MAX_SUBORCH_USD : MAX_WORKER_USD;
    const recordUsage = async (raw: string | undefined, id: string) => {
      const tokens = usageOfResponse(raw);
      usage.inputTokens += tokens.inputTokens;
      usage.outputTokens += tokens.outputTokens;
      usage.cacheReadTokens += tokens.cacheReadTokens ?? 0;
      usage.cacheWriteTokens += tokens.cacheWriteTokens ?? 0;
      if (tokens.fullPriceCacheTokens) usage.fullPriceCacheTokens = (usage.fullPriceCacheTokens ?? 0) + tokens.fullPriceCacheTokens;
      usage.costUsd += runModel.metering.coding ? costUsd(runModel.metering.coding, tokens) : 0;
      if (cachedTokens > 0 && tokens.inputTokens > 0) cachedTokens = tokens.inputTokens;
      const totals = { ...usage };
      runCap.note(await step.run(id, async () => {
        try {
          await convex.mutation(api.credits.recordRunUsage, {
            internalKey, messageId: parentMessageId, agentTaskId, source: runModel.metering.source,
            modelId: runModel.codingModel.id, model: runModel.codingModel.label, endsCall: true, ...totals,
          });
        } catch (error) {
          console.error("[credits] failed to record worker usage", error);
        }
        return await runCap.read();
      }));
    };
    // Rebuilt on replay with the memoized invoke results, like `recorded`.
    const childWrites: string[] = [];
    // The task's timeout runs from this event; read only inside a memoized step.
    const invokedAt = event.ts ?? Date.now();
    const timeoutMs = depth >= MAX_SWARM_DEPTH ? CHILD_WORKER_TIMEOUT_MS : subOrchestrator ? SUBORCH_TIMEOUT_MS : WORKER_TIMEOUT_MS;
    const askUser = createAskUserTool({
      internalKey, messageId: parentMessageId, agentTaskId, title: task.title, invokedAt, timeoutMs, addSteps: gate.addSteps,
      // A lead still has its own workers to run.
      ...(subOrchestrator ? { keepMs: CHILD_WORKER_TIMEOUT_MS + WORK_AFTER_ANSWER_MS } : {}),
    });
    const agentOptions: Parameters<typeof createAgent>[0] = {
      name: "swarm-worker",
      system: `${sharedSystem}## Your task: ${task.title}\nOwned paths: ${task.ownedPaths.join(", ")}`,
      model: codingModel,
      tools: [
        createListFilesTool(options), createReadFilesTool(options), createSearchFilesTool(options),
        ...[createWriteFilesTool(options), createEditFileTool(options), ...(supervised ? [] : [createDeleteFilesTool(options)])]
          .map(guardOwnedPaths(task.ownedPaths)),
        ...(subOrchestrator ? [createDelegateTasksTool({
          internalKey, projectId, messageId: parentMessageId, ownerId, model, originalPrompt, projectGuidance, supervised,
          parent: { taskId: task.taskId, agentTaskId, ownedPaths: task.ownedPaths, depth }, writtenPaths: childWrites, runCap,
        })] : []),
        askUser.tool,
        ...(depth === 1 ? [createMessageOrchestratorTool({ internalKey, messageId: parentMessageId, agentTaskId })] : []),
      ].map(refuseCutOffCalls).map(decodeJsonArgs),
      lifecycle: {
        onStart: async ({ agent, prompt, history }) => {
          // A summary can't act on a message: it stays unread, and the main agent is told so.
          const reads = depth === 1 && agent.name !== SUMMARY_AGENT_NAME;
          const read = await step.run("worker-turn-start", async () => {
            await beat();
            return reads ? await convex.mutation(api.helperMessages.readByHelper, { internalKey, agentTaskId, turn }) : [];
          });
          const turns = history ?? [];
          // Null in a turn that began before there were any.
          for (const text of read ?? []) {
            notes.push({ before: turns.length, message: { type: "text", role: "user", content: `${FROM_ORCHESTRATOR_NOTE}\n\n${text}` } });
          }
          const note = agent.name === SUMMARY_AGENT_NAME ? [{ type: "text" as const, role: "user" as const, content: creditStopped ? (capReached() ? runCap.texts.note : OUT_OF_CREDITS_NOTE) : STEP_BUDGET_NOTE }] : [];
          const fix = staticFixNote ? [{ type: "text" as const, role: "user" as const, content: staticFixNote }] : [];
          staticFixNote = "";
          return { prompt, history: [...trimFileHistory(withAddedMessages(turns, notes)), ...note, ...fix], stop: false };
        },
        onResponse: async ({ agent, result }) => {
          renameInvalidCalls(result.output, agent.tools.keys());
          decodeToolCalls(result.output);
          turn += 1;
          await recordUsage(result.raw, `worker-usage-${turn}`);
          if (agent.name === SUMMARY_AGENT_NAME) result.output = result.output.filter((m) => m.type !== "tool_call");
          emptyReplies.count(result);
          await recordSteps("worker-response", stepsFromResponse(result, turn, Date.now()));
          cutOff = hitOutputLimit(result.raw);
          if (cutOff) markCutOffCalls(result.output);
          return result;
        },
        onFinish: async ({ agent, result }) => {
          if (result.toolCalls.length) await recordSteps("worker-tool-results", stepsFromToolResults(result.toolCalls, Date.now()));
          const finishing = result.output.some((m) => m.type === "text" && m.role === "assistant") &&
            !result.output.some((m) => m.type === "tool_call") && !cutOff;
          const written = new Set(runWrittenPaths([...recorded.values()]));
          if (agent.name !== SUMMARY_AGENT_NAME && finishing && written.size && !staticChecked &&
              turn < maxSteps - 1 && usage.costUsd < maxUsd && !outOfCredits()) {
            staticChecked = true;
            const problems = await step.run("worker-static-check", async () => {
              try {
                const rows = await readBuildFiles(internalKey, projectId);
                const pathOf = buildPathIndex(rows);
                const paths = new Set<string>();
                const files: { path: string; content: string }[] = [];
                for (const row of rows) {
                  const path = row.type === "file" ? pathOf(row._id) : undefined;
                  if (!path) continue;
                  paths.add(path);
                  if (typeof row.content === "string") files.push({ path, content: row.content });
                }
                const shared = (path: string) => (path.startsWith("src/") && isFoundationPath(path)) ||
                  path.startsWith("src/data/") || path.startsWith("src/components/shared/");
                const sibling = (path: string) => ownsPath(siblingOwnedPaths ?? [], path);
                const own = (path: string) => ownsPath(task.ownedPaths, path);
                // Retain the manifest for projectChecks' Next.js skip; withhold uncertain export targets.
                const checkFiles = files.filter((f) => f.path === "package.json" || own(f.path) ||
                  (depth === 1 && siblingOwnedPaths !== undefined && !sibling(f.path) && shared(f.path) &&
                    f.content.length > FOUNDATION_PLACEHOLDER_MAX_CHARS));
                const findings = projectChecks(checkFiles, paths, written);
                const missing = findings.filter((f) => f.checkId === "import").map((f) => f.message).filter((message) => {
                  const file = files.find((f) => written.has(f.path) && message.endsWith(` (imported by ${f.path})`));
                  if (!file) return false;
                  const specifier = message.slice(0, -` (imported by ${file.path})`.length);
                  const targets = localCandidates(file.path, specifier)?.flatMap((candidate) =>
                    RESOLVE_SUFFIXES.map((suffix) => candidate + suffix)).filter((path) => /^(src|public)\//.test(path)) ?? [];
                  // Old events and nested plans cannot prove that an outside path has no owner.
                  return targets.some(own) || (depth === 1 && siblingOwnedPaths !== undefined && targets.length > 0 &&
                    targets.every((path) => !sibling(path) && !shared(path)));
                });
                const exports = findings.filter((f) => f.checkId === "export" &&
                  [...written].some((path) => f.message.startsWith(`${path}:`) || f.message.startsWith(`${path} imports `)))
                  .map((f) => f.message);
                return [...missing, ...exports].slice(0, 10);
              } catch {
                // Advisory only: a failed snapshot must not prevent the handoff.
                return [];
              }
            });
            if (problems.length) {
              const firstSummary = result.output.flatMap((m) => m.type === "text" && m.role === "assistant"
                ? [typeof m.content === "string" ? m.content : m.content.map((c) => c.text).join("")] : []).join("\n");
              repairNeeds = splitSuggestions(firstSummary).content.match(/^NEEDS:[\s\S]*/m)?.[0].trim() ?? "";
              staticFixNote = `Fix these before finishing (within your owned paths; report missing shared contracts in NEEDS):\n- ${problems.join("\n- ")}\n` +
                "Read the shared contract files you use (src/types/*, src/data/*, src/components/shared/*) ONCE; verify exact field/export names and that your page's export matches src/App.tsx. " +
                "Give the FULL final summary again, including any NEEDS: lines for dependencies, shared edits, or integration requirements.";
            }
          }
          return result;
        },
      },
    };
    const worker = refuseUnknownTools(createAgent(agentOptions));
    // Same tools so the history's tool calls stay valid; the model is barred from calling them.
    const summaryAgent = createAgent({ ...agentOptions, name: SUMMARY_AGENT_NAME, model: withoutToolCalls(codingModel) });
    const network = createNetwork({
      name: "swarm-worker-network",
      agents: [worker, summaryAgent],
      maxIter: maxSteps,
      router: ({ network, callCount }) => {
        const last = network.state.results.at(-1);
        if (last?.agentName === SUMMARY_AGENT_NAME) return undefined;
        const hasCalls = last?.output.some((m) => m.type === "tool_call");
        const hasText = last?.output.some((m) => m.type === "text" && m.role === "assistant");
        if (outOfCredits()) {
          creditStopped = true;
          if (hasText && !hasCalls) return undefined;
          unfinished = true;
          return summaryAgent;
        }
        if (last && hasText && !hasCalls && !cutOff && !staticFixNote) return undefined;
        if (emptyReplies.gaveUp) {
          unfinished = true;
          return undefined;
        }
        // BYOK is unpriced, so only the step cap bounds it.
        if (callCount >= maxSteps - 1 || usage.costUsd >= maxUsd) {
          unfinished = true;
          return summaryAgent;
        }
        return worker;
      },
    });

    let result;
    try {
      result = await gate.run(() => network.run(task.brief), callOf);
    } catch (error) {
      // Refused mid-task: what it wrote is real and its usage is recorded, so it still reports.
      if (!gate.refusal()) throw error;
      unfinished = true;
    }
    let refused = gate.refusal();
    const raw = result?.state.results.at(-1)?.output.flatMap((m) => m.type === "text" && m.role === "assistant"
      ? [typeof m.content === "string" ? m.content : m.content.map((c) => c.text).join("")] : []).join("\n").trim() ?? "";
    // The shared prompt asks for follow-up chips (#256); a worker's are never shown.
    const noAnswer = emptyReplies.gaveUp && !creditStopped;
    let reply = splitSuggestions(raw).content || (noAnswer ? NO_ANSWER_MESSAGE : "The worker finished without a summary.");
    if (repairNeeds && !/^NEEDS:/m.test(reply)) reply += `\n${repairNeeds}`;
    if (askUser.report()) reply += `\n\n${askUser.report()}`;
    const repairBudget = new AbortController();
    if (usage.costUsd >= maxUsd || outOfCredits()) repairBudget.abort();
    let repairTurn = 0;
    const check = refused ? null : await gate.run(() => selfCheckWorker({
      step, internalKey, projectId, messageId: parentMessageId, agentTaskId, ownedPaths: task.ownedPaths,
      invokedAt, timeoutMs,
      model: codingModel, supervised, onEvent: (event) => recordSteps("worker-self-check", [selfCheckStep(event, Date.now())]),
      signal: AbortSignal.any([repairBudget.signal, gate.signal]),
      onResponse: async (raw) => {
        await recordUsage(raw, `worker-self-check-usage-${++repairTurn}`);
        if (outOfCredits()) {
          creditStopped = true;
          unfinished = true;
        }
        if (usage.costUsd >= maxUsd || outOfCredits()) repairBudget.abort();
      },
    }), callOf);
    refused = gate.refusal();
    if (refused) unfinished = true;
    // Stored as done: what it wrote is real; the orchestrator reads the prefix.
    const summary = refused ? `Unfinished: ${refused}` : noAnswer ? `Unfinished: ${reply}` : creditStopped ? `${capReached() ? runCap.texts.reply : OUT_OF_CREDITS_REPLY}\n\n${reply}` : unfinished ? `Unfinished (step or cost cap): ${reply}` : reply;
    lastHeartbeat.delete(agentTaskId);
    const writtenPaths = [...new Set([...childWrites, ...runWrittenPaths([...recorded.values()]), ...(check?.filesChanged ?? [])])];
    await step.run("finish-worker", async () => {
      await convex.mutation(api.agentTasks.finishTask, {
        internalKey, agentTaskId, status: "done", summary, selfCheck: check?.selfCheck, writtenPaths, ...(unfinished ? { unfinished } : {}),
      });
      await tellMainAgent(event.data as SwarmWorkerEvent);
    });
    return {
      status: unfinished ? "unfinished" : "done", summary, writtenPaths, ...(check ? { selfCheck: check.selfCheck } : {}),
    };
  },
);
