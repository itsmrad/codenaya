import type { Tool } from "@inngest/agent-kit";

import type { createInferenceGate } from "@/features/ai-providers/server/inference-gate";

import type { Doc, Id } from "../../../../../convex/_generated/dataModel";
import { describeToolCall } from "../../agent-steps";
import { type RunQuestion, createWaitForAnswer } from "../../server/wait-for-answer";
import { WRITE_TOOLS } from "../build-check-gate";
import { MAX_RUN_INNGEST_STEPS } from "../constants";
import { deleteRefs, findDeletes } from "../tools/delete-files";
import { SUPERVISION_REFUSAL } from "./json-args";

/**
 * A supervised run asks its owner before it changes the project: before each
 * delete ("deletes"), or also once before its first other change ("changes").
 * Tools of connected services are never touched here: they have their own approvals.
 *
 * Only a yes lets the call run. After anything else the run changes nothing
 * more, with any tool: one that went on could reach the same end another way.
 */

/** The agent's own tools that change the project. A new write tool is asked about once the build check knows it. */
const CHANGE_TOOLS: ReadonlySet<string> = new Set([...WRITE_TOOLS, "createFolder", "setEnvVarFromRef"]);

const YES = "yes";

/** What a run's first change is, above the names it is about. The other tools write files. */
const FIRST_CHANGE: Record<string, string> = {
  createFolder: "First, a new folder:",
  createImage: "First, a new picture:",
  delegateTasks: "First, work for its helpers:",
  renameFile: "First, a new name for a file or folder:",
  scaffoldViteApp: "First, the starter files of a new app",
  setEnvVarFromRef: "First, an environment variable:",
};

/** Why a call did not run, for the model. Only "answered" is the user's own no. */
const REASONS = {
  answered: "The user was asked first and said no.",
  expired: "The user has to be asked first, and nobody answered in time. That is not a no: they may not have seen the question.",
  unavailable: "The user has to be asked first, and the question could not be asked. They did not say no.",
  stepLimit: "The user has to be asked first, and this run is at its step limit, so they were not asked. They did not say no.",
};

const refusalFor = (reason: keyof typeof REASONS) =>
  `${SUPERVISION_REFUSAL} ${REASONS[reason]} This run can't change the project any more, so stop changing files, also with other tools. ` +
  "Tell the user in a few words what is done, what is not and why, and ask how they want to go on.";

const promptNote = (askBefore: NonNullable<Doc<"projects">["askBefore"]>) => `

## Supervision
The user wants to be asked before ${askBefore === "deletes" ? "you delete files or folders" : "your first change to the project, and before each delete"}. The tools do that: call them as usual, they ask the user and wait for the answer. Don't ask in the chat first.
- Put what you want to delete in one deleteFiles call, and make it after the other changes. Never empty a file or move its content away instead of deleting it.
- Workers can't delete files: delete what they name yourself.
- When a call was not allowed, stop changing the project and tell the user what is left.`;

/** For a worker's prompt, whose tools leave out deleteFiles. */
export const SUPERVISED_WORKER_NOTE = `
You can't delete files in this run: the user is asked first, by the orchestrator. Name each file to delete, and why, in your NEEDS: section, and don't empty it instead.
`;

export interface Supervision {
  /** Whether the run asks at all. Its workers and its build repair, which can't ask, then can't delete. */
  active: boolean;
  promptNote: string;
  /** Wraps every tool of the agent; one that changes nothing stays as it is. */
  guard: (tool: Tool.Any) => Tool.Any;
  /** Whether a change was not allowed, so that nothing may push the run to change more. */
  stopped: () => boolean;
}

const UNSUPERVISED: Supervision = { active: false, promptNote: "", guard: (tool) => tool, stopped: () => false };

/** Make one per execution of the function body: what was answered is rebuilt on every replay, as the tool calls run again in order. */
export const createSupervision = ({ askBefore, internalKey, projectId, messageId, gate }: {
  /** The project's choice when the run started. */
  askBefore: Doc<"projects">["askBefore"];
  internalKey: string;
  projectId: Id<"projects">;
  messageId: Id<"messages">;
  gate: Pick<ReturnType<typeof createInferenceGate>, "steps" | "addSteps">;
}): Supervision => {
  if (!askBefore) return UNSUPERVISED;

  const waitForAnswer = createWaitForAnswer({ internalKey, messageId });
  let refusal: string | undefined;
  let changesAllowed = askBefore === "deletes";

  /** The refusal, or undefined for a yes. */
  const ask = async (step: unknown, question: RunQuestion) => {
    // A slow answer takes up to 37 Inngest steps, as an approval does.
    if (gate.steps() >= MAX_RUN_INNGEST_STEPS) return (refusal = refusalFor("stepLimit"));
    const outcome = await waitForAnswer(step, question);
    gate.addSteps(outcome.skippedSleeps);
    if (outcome.state === "answered" && outcome.optionId === YES) return undefined;
    return (refusal = refusalFor(outcome.state));
  };

  const askToDelete = (step: unknown, paths: string[]) => ask(step, {
    question: paths.length === 1 ? `Delete ${paths[0]}?`
      : `Delete these ${paths.length} ${paths.some((path) => path.endsWith("/")) ? "files and folders" : "files"}?`,
    ...(paths.length > 1 ? { detail: paths.join("\n") } : {}),
    options: [{ id: YES, label: "Delete" }, { id: "no", label: "Don't delete, and stop here" }],
  });

  const askToChange = (step: unknown, name: string, input: Record<string, unknown>) => {
    // Names only: a file's content and a variable's value are never shown.
    const targets = describeToolCall({ name, input }, () => undefined);
    return ask(step, {
      question: "Let the agent change this project? It asks once per message, and again before it deletes anything.",
      detail: [FIRST_CHANGE[name] ?? "First, these files:", ...targets].join("\n"),
      options: [{ id: YES, label: "Allow changes" }, { id: "no", label: "Don't change anything" }],
    });
  };

  const guard = (tool: Tool.Any): Tool.Any => CHANGE_TOOLS.has(tool.name) ? {
    ...tool,
    handler: async (input, opts) => {
      if (refusal) return refusal;
      const params = (input ?? {}) as Record<string, unknown>;

      if (tool.name === "deleteFiles") {
        const named = deleteRefs(params);
        if ("error" in named) return named.error;
        if (!opts?.step) return (refusal = refusalFor("unavailable"));
        // Everything that would go, so that a folder doesn't hide its files. A call that can't work asks nothing.
        const found = await opts.step.run("list-files-to-delete", async () => {
          const deletes = await findDeletes(internalKey, projectId, named.refs);
          if ("error" in deletes) return { error: deletes.error };
          const { index, targets } = deletes;
          const paths = targets.flatMap(({ file, path }) => file.type === "folder"
            ? [`${path}/`, ...[...index.byPath].flatMap(([inside, entry]) => entry.file && inside.startsWith(`${path}/`) ? [inside] : [])]
            : [path]);
          return { paths: [...new Set(paths)].sort() };
        });
        if (!("paths" in found)) return found.error;
        return await askToDelete(opts.step, found.paths) ?? tool.handler(input, opts);
      }

      // Deciding to build without workers changes nothing.
      const solo = tool.name === "delegateTasks" && !(params as { tasks?: unknown[] }).tasks?.length;
      if (!changesAllowed && !solo) {
        const refused = await askToChange(opts?.step, tool.name, params);
        if (refused) return refused;
        changesAllowed = true;
      }
      return tool.handler(input, opts);
    },
  } : tool;

  return { active: true, promptNote: promptNote(askBefore), guard, stopped: () => refusal !== undefined };
};
