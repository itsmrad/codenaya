import type { Tool } from "@inngest/agent-kit";
import { FOUNDATION_PLACEHOLDER_MAX_CHARS, isFoundationPath, ownsPath, touchesPaths } from "../../swarm";
import { HELPERS_AT_WORK_REFUSAL } from "./json-args";

/** The paths a path-based write acts on; undefined for a tool that writes no file paths. */
const writePaths = (name: string, params: Record<string, unknown> | undefined): unknown[] | undefined => {
  switch (name) {
    case "writeFiles":
      return Array.isArray(params?.files) ? params.files.map((file) => (file as { path?: unknown } | null)?.path) : [];
    case "editFile":
    case "updateFile": return [params?.path];
    case "deleteFiles": return Array.isArray(params?.paths) ? params.paths : [];
  }
};

/** Refuse the whole write before calling the underlying tool, including legacy id inputs. */
export const guardOwnedPaths = (ownedPaths: readonly string[]) => (tool: Tool.Any): Tool.Any => ({
  ...tool,
  handler: (input, opts) => {
    const paths = writePaths(tool.name, input as Record<string, unknown>);
    if (!paths) return tool.handler(input, opts);
    if (!paths.length || paths.some((path) => typeof path !== "string" || !ownsPath(ownedPaths, path))) {
      return "Error: Write refused. Use only your owned paths; ask the orchestrator for shared or outside changes in NEEDS:.";
    }
    return tool.handler(input, opts);
  },
});

/** Every foundation refusal starts with this, so the swarm gate can see one and force delegateTasks. */
export const FOUNDATION_REFUSAL = "Error: Swarm mode:";
/** Writes that name files by id or folder, which the foundation guard cannot judge. */
const ID_WRITE_TOOLS = new Set(["createFiles", "renameFile"]);

/** Tools that act on the whole project, or name files by id: none may run beside a helper that still writes. */
const WHOLE_PROJECT_TOOLS = new Set([...ID_WRITE_TOOLS, "scaffoldViteApp", "scaffoldExpoApp"]);

/**
 * A swarm orchestrator while helpers work (ADR 0027): their files are theirs until they have reported,
 * and a build of half-written files says nothing. `atWork` gives the helpers that have not reported.
 */
export const guardHelperFiles = (atWork: () => { title: string; ownedPaths: string[] }[]) => (tool: Tool.Any): Tool.Any => ({
  ...tool,
  handler: (input, opts) => {
    const helpers = atWork();
    if (!helpers.length) return tool.handler(input, opts);
    if (tool.name === "checkBuild") {
      return `${HELPERS_AT_WORK_REFUSAL} the build is checked once, when all have reported. End your turn; you are woken then.`;
    }
    if (WHOLE_PROJECT_TOOLS.has(tool.name)) {
      return `${HELPERS_AT_WORK_REFUSAL} ${tool.name} has to wait until all have reported. Use writeFiles or editFile for files that no helper owns.`;
    }
    const params = input as Record<string, unknown>;
    const paths = tool.name === "createImage" ? [params?.path] : writePaths(tool.name, params);
    if (!paths) return tool.handler(input, opts);
    const owner = helpers.find(({ ownedPaths }) => !paths.length || paths.some((path) => typeof path !== "string" || touchesPaths(ownedPaths, path)));
    if (!owner) return tool.handler(input, opts);
    return `${HELPERS_AT_WORK_REFUSAL} "${owner.title}" still writes ${owner.ownedPaths.join(", ")}, so nothing was changed. ` +
      "If the user asked for this change, send it to that helper with messageHelper, or make it when it has reported.";
  },
});

/**
 * A swarm orchestrator before delegation (`open` false): it writes only the shared foundation
 * (`isFoundationPath`) and one-line placeholders for new files, which the owning worker overwrites.
 * `existing` returns the first of the paths that already holds a file: a real page is never stubbed out.
 */
export const guardFoundation = (open: () => boolean, existing: (paths: string[]) => Promise<string | null>) => (tool: Tool.Any): Tool.Any => ({
  ...tool,
  handler: async (input, opts) => {
    if (open()) return tool.handler(input, opts);
    if (ID_WRITE_TOOLS.has(tool.name)) {
      return `${FOUNDATION_REFUSAL} before delegateTasks, write the shared foundation with writeFiles or editFile.`;
    }
    const params = input as Record<string, unknown>;
    const paths = writePaths(tool.name, params);
    if (!paths) return tool.handler(input, opts);
    const files = tool.name === "writeFiles" && Array.isArray(params?.files) ? params.files as Array<{ content?: unknown } | null> : [];
    const placeholder = (i: number) => {
      const content = files[i]?.content;
      return typeof content === "string" && content.length <= FOUNDATION_PLACEHOLDER_MAX_CHARS;
    };
    const blocked = paths.find((path, i) => typeof path !== "string" || !(isFoundationPath(path) || placeholder(i)));
    if (blocked !== undefined) {
      return `${FOUNDATION_REFUSAL} ${String(blocked)} belongs to a worker. Call delegateTasks now with 2-4 tasks that own it.`;
    }
    const stubs = (paths as string[]).filter((path) => !isFoundationPath(path));
    const taken = stubs.length === 0 ? null
      : opts?.step ? await opts.step.run("swarm-placeholder-check", () => existing(stubs)) : await existing(stubs);
    if (taken) {
      return `${FOUNDATION_REFUSAL} ${taken} already exists, so it belongs to a worker; placeholders are for new files only. Call delegateTasks now with 2-4 tasks that own it.`;
    }
    return tool.handler(input, opts);
  },
});
