import { createTool } from "@inngest/agent-kit";

import { resolveWorkerModel } from "@/features/ai-providers/server/resolve-run-model";
import { inngest } from "@/inngest/client";
import { convex } from "@/lib/convex-client";
import { getAppError } from "@/lib/convex-error";

import { api } from "../../../../../convex/_generated/api";
import type { Id } from "../../../../../convex/_generated/dataModel";
import type { AgentModelChoice } from "../../agent-models";
import { runWrittenPaths } from "../../agent-steps";
import {
  CHILD_WORKER_TIMEOUT_MS, MAX_SWARM_AGENTS, MAX_SWARM_DEPTH, SUBORCH_TIMEOUT_MS, type SwarmPlan,
  WORKER_TIMEOUT_MS, capOriginalPrompt, delegatePlanSchema, validatePlan,
} from "../../swarm";
import { cleanupSwarmSandboxes, seedSwarmSnapshot, seedsSwarms } from "../../swarm-sandbox";
import { SWARM_SEED_EVENT } from "../seed-swarm";
import { type SwarmWorkerEvent, type SwarmWorkerResult, swarmWorker } from "../swarm-worker";
import type { RunCap } from "../lib/run-cap";
import type { SwarmState } from "../lib/swarm-helpers";
import { type TaskEnd, taskReport } from "../lib/task-report";
import { folderEnsurer, folderPaths, getProjectFiles, indexProjectFiles, lockedPathError, splitPath } from "./paths";

interface DelegateTasksToolOptions {
  internalKey: string;
  projectId: Id<"projects">;
  messageId: Id<"messages">;
  ownerId: string;
  model: AgentModelChoice;
  /** The user's request (`swarmRequest`), handed to each worker; capped by `capOriginalPrompt`. */
  originalPrompt?: string;
  /** The project's instruction sections, handed to each worker as built (`processMessage`). */
  projectGuidance?: string;
  /** The owner is asked before files are deleted: the workers can't delete (`supervise.ts`). */
  supervised?: boolean;
  /** The project's limit per run, which its workers share. */
  runCap?: RunCap;
  /** A sub-orchestrator's call (depth 1): its task, whose owned paths its workers split. */
  parent?: { taskId: string; agentTaskId: Id<"agentTasks">; ownedPaths: string[]; depth: number };
  /** Collects the paths its workers wrote, for the sub-orchestrator's own report. */
  writtenPaths?: string[];
  /** How deep this run's swarm may go (see `validatePlan`); Convex enforces it too. */
  maxDepth?: number;
  /** Shared with `swarmRun`: `delegated` opens its write gate, `atWork` says whose files are not the run's own. */
  state?: SwarmState;
  /** Set when the request must be split: a solo call is refused with this reason. */
  soloRefusal?: string;
}

type Task = SwarmPlan["tasks"][number];

/** A task the user stopped (`agentTasks.stopTask`), and what it wrote. */
interface StoppedTask { taskId: string; title: string; writtenPaths: string[] }

/** How an awaited worker ended, as its report says it. `rowId` is the task's id on the board. */
const taskEnd = (task: Task, settled: PromiseSettledResult<SwarmWorkerResult>, stopped: StoppedTask[], rowId: string): TaskEnd => {
  const result = settled.status === "fulfilled" ? settled.value
    : { status: "error" as const, summary: String((settled.reason as { message?: unknown })?.message ?? settled.reason), writtenPaths: [], selfCheck: undefined };
  // The user's word, whatever the worker still returned.
  const own = stopped.find(({ taskId }) => taskId === rowId);
  return {
    ...result,
    taskId: task.id, title: task.title, ownedPaths: task.ownedPaths,
    ...(own ? { status: "stopped" as const, writtenPaths: [...new Set([...result.writtenPaths, ...own.writtenPaths])] } : {}),
    stoppedWorkers: stopped.filter(({ taskId }) => taskId.startsWith(`${rowId}/`)).map(({ title }) => title),
  };
};

/** Inside a step. An event id per task: a retry of the step starts none twice. */
const startHelpers = async ({ projectId, messageId, events }: { projectId: Id<"projects">; messageId: Id<"messages">; events: SwarmWorkerEvent[] }) => {
  await inngest.send(events.map((data) => ({ id: `agent-task-${data.agentTaskId}`, name: "agent-task/run", data })));
  if (seedsSwarms()) await inngest.send({ id: `swarm-seed-${messageId}`, name: SWARM_SEED_EVENT, data: { projectId, messageId } });
};

/**
 * Swarm mode's orchestrator tool: runs 2-4 tasks with disjoint owned paths as
 * parallel swarm-worker functions. Once per run. The main agent gets an answer as
 * soon as they have started, and reads their reports as they come (ADR 0027). A
 * sub-orchestrator (`parent`) gets it for 2-3 workers inside its own paths (depth 2)
 * and awaits their reports here: nobody talks to it meanwhile.
 */
export const createDelegateTasksTool = ({
  internalKey, projectId, messageId, ownerId, model, originalPrompt, projectGuidance, supervised, runCap, parent, writtenPaths, maxDepth = MAX_SWARM_DEPTH,
  // Rebuilt on every replay: handlers re-run in order, so the first valid call sets it again.
  state = { delegated: false }, soloRefusal,
}: DelegateTasksToolOptions) => {
  const depth = parent?.depth ?? 0;
  const subOrchestrators = !parent && maxDepth >= MAX_SWARM_DEPTH;
  return createTool({
    name: "delegateTasks",
    description:
      "Run 2-4 tasks in parallel, each by a worker that writes only its owned paths. ownedPaths must be files or folders under src/ or public/ (e.g. src/pages/Home.tsx, src/components/gallery, public), disjoint between tasks. " +
      "Root config and the shared files (index.html, package.json, configs; Vite: src/App.tsx, src/main.tsx, src/index.css; Next.js: src/app/layout.tsx, src/app/globals.css, src/app/page.tsx, src/app/providers.tsx, src/middleware.ts) are yours: write them before delegating. Call it once, after writing the shared foundation. " +
      (parent ? "Returns each task's report: done, unfinished or failed, the files it wrote, and its NEEDS: requests."
        : "Returns as soon as the workers have started. Each report (done, unfinished or failed, the files it wrote, and its NEEDS: requests) comes to you as a message.") +
      (subOrchestrators ? " A task with role \"sub-orchestrator\" (at most 2) splits its own paths among up to 3 workers." : ""),
    parameters: delegatePlanSchema,
    handler: async (input, { step }) => {
      if (state.delegated) return "Error: already delegated, integrate now.";
      if (depth >= MAX_SWARM_DEPTH) return "Error: Workers cannot delegate; build it yourself.";
      // The board shows the reason from this call's recorded step (`swarmSoloReason`).
      if (input.solo && !input.tasks?.length) {
        if (soloRefusal) return `Error: Swarm mode: this request is split among workers (${soloRefusal}). Delegate 2-4 tasks.`;
        state.delegated = true;
        return "Building solo: build it yourself, then run checkBuild.";
      }
      const plan = validatePlan(input, { withinPaths: parent?.ownedPaths, maxDepth });
      if (typeof plan === "string") return plan;
      if (!step) throw new Error("delegateTasks runs only inside an Inngest function");

      // Owned paths are canonical (no trailing "/"): create each one's parent folders up front, so two
      // workers never race to create the same folder. A user lock is refused here, before any task exists.
      const lockError = await step.run("ensure-swarm-folders", async () => {
        const index = indexProjectFiles(await getProjectFiles(internalKey, projectId));
        const paths = plan.tasks.flatMap((task) => task.ownedPaths);
        const locked = paths.map((path) => lockedPathError(index, path, true)).find(Boolean);
        if (locked) return locked;
        const ensureFolder = folderEnsurer(internalKey, projectId, folderPaths(index), messageId);
        for (const path of paths) await ensureFolder(splitPath(path).dir);
        return null;
      });
      if (lockError) return `Error: ${lockError} Re-plan without it.`;
      state.delegated = true;

      // Only the models' ids and labels leave these steps, never a model or its key.
      const workerModel = await step.run("resolve-worker-model", async () =>
        (await resolveWorkerModel({ internalKey, projectId, choice: model })).codingModel);
      const subModel = plan.tasks.some((task) => task.role === "sub-orchestrator")
        ? await step.run("resolve-suborch-model", async () =>
          (await resolveWorkerModel({ internalKey, projectId, choice: model, role: "sub-orchestrator" })).codingModel)
        : workerModel;
      const created = await step.run("create-agent-tasks", async () => {
        try {
          const ids = await convex.mutation(api.agentTasks.createTasks, {
            internalKey,
            messageId,
            projectId,
            byok: Boolean(model.keyId),
            tasks: plan.tasks.map((task) => {
              const role = task.role ?? "worker";
              const { id: modelId, label } = role === "sub-orchestrator" ? subModel : workerModel;
              return {
                taskId: parent ? `${parent.taskId}/${task.id}` : task.id,
                role,
                title: task.title,
                brief: task.brief,
                ownedPaths: task.ownedPaths,
                modelId,
                model: label,
                ...(parent ? { parentTaskId: parent.taskId } : {}),
              };
            }),
          });
          return parent ? ids : { started: ids };
        } catch (error) {
          const code = getAppError(error)?.code;
          if (code === "LIMIT_EXCEEDED" || code === "CONFLICT") return code;
          throw error;
        }
      });
      if (created === "LIMIT_EXCEEDED") return `Error: The swarm already runs ${MAX_SWARM_AGENTS} agents; build these tasks yourself.`;
      // One platform swarm per owner at a time (ADR 0013).
      if (created === "CONFLICT") return "Error: another swarm is already running for this account; build this one yourself.";

      const planOverview = `## Swarm plan\n${plan.tasks
        .map((task) => `- ${task.id} (${task.title}): ${task.ownedPaths.join(", ")}`)
        .join("\n")}`;
      const eventOf = (agentTaskId: Id<"agentTasks">, task: Task) => ({
        parentMessageId: messageId,
        agentTaskId,
        ...(parent ? { parentAgentTaskId: parent.agentTaskId } : {}),
        projectId,
        ownerId,
        model,
        planOverview,
        ...(plan.design ? { design: plan.design } : {}),
        siblingOwnedPaths: plan.tasks.filter((other) => other.id !== task.id).flatMap((other) => other.ownedPaths),
        ...(originalPrompt ? { originalPrompt: capOriginalPrompt(originalPrompt) } : {}),
        ...(projectGuidance ? { projectGuidance } : {}),
        ...(supervised ? { supervised } : {}),
        ...(runCap?.limit ? { runCreditLimit: runCap.limit } : {}),
        depth: depth + 1,
      } satisfies SwarmWorkerEvent);

      if (!Array.isArray(created)) {
        await step.run("start-helpers", () => startHelpers({ projectId, messageId, events: plan.tasks.map((task, i) => eventOf(created.started[i], task)) }));
        state.atWork = plan.tasks.map(({ id, title, ownedPaths }) => ({ taskId: id, title, ownedPaths }));
        return `Started ${plan.tasks.length} helpers: ${plan.tasks.map(({ title }) => title).join(", ")}. They work on their own and report to you as they finish. ` +
          "Tell the user in one or two sentences what you started, then end your turn. Don't write their files, and don't run checkBuild until all have reported.";
      }

      // Awaited: a sub-orchestrator's workers, and a main agent's in a run that began before ADR 0027.
      const agentTaskIds = created;
      // Beside the workers (a parallel step), for their optional self-checks; null while that is off.
      const foundation = parent ? Promise.resolve(null)
        : step.run("swarm-foundation", () => seedSwarmSnapshot({ internalKey, projectId, messageId })).catch(() => null);
      const settled = await Promise.allSettled(
        plan.tasks.map((task, i) =>
          step.invoke(`run-task-${task.id}`, {
            function: swarmWorker,
            data: eventOf(agentTaskIds[i], task),
            timeout: parent ? CHILD_WORKER_TIMEOUT_MS : task.role === "sub-orchestrator" ? SUBORCH_TIMEOUT_MS : WORKER_TIMEOUT_MS,
          }) as Promise<SwarmWorkerResult>,
        ),
      );
      for (const result of settled) if (result.status === "fulfilled") writtenPaths?.push(...result.value.writtenPaths);

      // A timed-out worker keeps running: stop it so it can't write after the integration build.
      const failed = agentTaskIds.filter((_, i) => settled[i].status === "rejected");
      if (failed.length) {
        await step.run("stop-failed-tasks", async () => {
          await inngest.send(failed.map((agentTaskId) => ({ name: "agent-task/cancel", data: { agentTaskId } })));
          // A cancelled worker skips its onFailure, so its row is closed here.
          await Promise.all(failed.map((agentTaskId) => convex.mutation(api.agentTasks.finishTask, {
            internalKey, agentTaskId, status: "error", error: "The worker failed or timed out.",
          })));
        });
      }

      const stopped = await step.run("read-stopped-tasks", async (): Promise<StoppedTask[]> =>
        (await convex.query(api.agentTasks.listStopped, { internalKey, messageId }))
          .map(({ taskId, title, steps }) => ({ taskId, title, writtenPaths: runWrittenPaths(steps) })));
      // What they used counts before this run's next model call.
      if (runCap?.limit) runCap.note(await step.run("read-run-credits", runCap.read));

      const snapshotId = await foundation;
      if (snapshotId) await step.run("swarm-sandbox-cleanup", () => cleanupSwarmSandboxes({ messageId, snapshotId }));

      const reports = [
        ...plan.tasks.map((task, i) => taskReport(taskEnd(task, settled[i], stopped, parent ? `${parent.taskId}/${task.id}` : task.id))),
        parent
          ? "Integrate now: apply the NEEDS: requests inside your owned paths, finish failed or unfinished tasks, and pass the rest on in your own NEEDS:."
          : "Integrate now: apply every NEEDS: request, finish failed or unfinished tasks, then run checkBuild.",
      ].join("\n\n");
      // An error result is not a write, so a swarm that wrote nothing can't complete a first build (#338).
      // shortcut: a timed-out worker's partial writes are unknown here; the integrator rewrites its task.
      const wrote = settled.some((result) => result.status === "fulfilled" && result.value.writtenPaths.length > 0);
      state.workersWrote = wrote;
      const except = stopped.length ? ", except what the user stopped" : "";
      return wrote ? reports : `Error: No worker wrote any files; build these tasks yourself${except}.\n\n${reports}`;
    },
  });
};
