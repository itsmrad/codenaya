import { type Tool, createTool } from "@inngest/agent-kit";
import { z } from "zod";

import { applyEdits } from "@/features/conversations/inngest/tools/edit-file";
import { checkPackageVersions } from "@/features/conversations/inngest/tools/package-versions";
import {
  getProjectFiles,
  indexProjectFiles,
  invalidPathError,
  lockedPathError,
  normalizePath,
  splitPath,
} from "@/features/conversations/inngest/tools/paths";
import { syntaxErrorNote } from "@/features/conversations/inngest/tools/syntax-error";
import { exists } from "@/features/sandbox-preview/server/provider/helpers";
import type { Sandbox } from "@/features/sandbox-preview/server/provider/types";

import type { Id } from "../../../../convex/_generated/dataModel";

/**
 * A repair the user's project gets only once it passed (#350): its writes are held here and
 * copied into the repair sandbox alone. `base` is what the repair started from, null for no file;
 * `content` is what it made of it, null for deleted.
 *
 * Rebuilt on every Inngest replay from the results of the tools' own steps. Never read back from
 * the sandbox, where a package's install script could have changed it.
 */
export type HeldChange = { path: string; base: string | null; content: string | null };
export type HeldFiles = Map<string, HeldChange>;

export const heldChanges = (held: HeldFiles) => [...held.values()].filter(({ base, content }) => base !== content);

const READ = { requestTimeoutMs: 10_000 };

const pathsSchema = z.object({ paths: z.array(z.string()).min(1) });
const filesSchema = z.object({ files: z.array(z.object({ path: z.string(), content: z.string() })).min(1) });
const editsSchema = z.object({
  path: z.string(),
  edits: z.array(z.object({ oldText: z.string(), newText: z.string(), replaceAll: z.boolean().optional() })).min(1),
});

/** The repair agent's file tools, with the names and refusals of the chat agent's, on `held` and the sandbox's copy. */
export const heldRepairTools = ({
  projectId, internalKey, name, connect, dir, held, mayTouch, signal, supervised, written,
}: {
  projectId: Id<"projects">;
  internalKey: string;
  /** Prefixes every step id. */
  name: string;
  connect: () => Promise<Sandbox>;
  dir: string;
  held: HeldFiles;
  /** Neither a secret nor a generated file, and within the caller's own limits. */
  mayTouch: (path: string) => boolean;
  signal?: AbortSignal;
  supervised?: boolean;
  /** Gets the paths each call changed, on replays too. */
  written: string[];
}): Tool.Any[] => {
  const current = async (path: string) => {
    const change = held.get(path);
    if (change) return change.content;
    const sandbox = await connect();
    const target = `${dir}/${path}`;
    return (await exists(sandbox, target, READ)) ? await sandbox.readFile(target, "text", READ) : null;
  };

  const tool = <T extends z.ZodType>(
    toolName: string,
    description: string,
    parameters: T,
    /** Runs in a step: what the model reads, and the new content by path. */
    work: (input: z.infer<T>) => Promise<{ message: string; contents?: Array<[string, string | null]> }>,
  ): Tool.Any =>
    createTool({
      name: toolName,
      description,
      parameters: parameters as never,
      handler: async (input, { step }) => {
        if (signal?.aborted) return "Error: Cancelled";
        const parsed = parameters.safeParse(input);
        if (!parsed.success) return `Error: ${parsed.error.issues[0].message}`;
        const run = async () => {
          const { message, contents = [] } = await work(parsed.data);
          const changes: HeldChange[] = [];
          for (const [path, content] of contents) {
            changes.push({ path, base: held.has(path) ? held.get(path)!.base : await current(path), content });
          }
          return { message, changes };
        };
        try {
          const { message, changes } = step ? await step.run(`${name}:held-${toolName}`, run) : await run();
          for (const change of changes) {
            held.set(change.path, change);
            written.push(change.path);
          }
          return message;
        } catch (error) {
          return `Error: ${toolName} failed (${error instanceof Error ? error.message : "Unknown error"})`;
        }
      },
    });

  /** The paths as the project spells them, or why one of them may not be changed: then none is. */
  const writable = async (raws: string[], isDelete = false): Promise<{ error: string } | { paths: string[] }> => {
    const index = indexProjectFiles(await getProjectFiles(internalKey, projectId));
    const paths: string[] = [];
    for (const raw of raws) {
      const path = normalizePath(raw);
      if (path === undefined) return { error: invalidPathError(raw) };
      if (!mayTouch(path)) return { error: `Error: "${path}" can't be changed here.` };
      const locked = lockedPathError(index, path, isDelete);
      if (locked) return { error: `Error: ${locked}` };
      const entry = index.byPath.get(path);
      if (entry?.folder && !entry.file) return { error: `Error: "${path}" is a folder. Name the files inside it.` };
      paths.push(path);
    }
    return { paths };
  };

  return [
    tool("readFiles", "Read the content of files from the project. Returns each file's path and content.", pathsSchema, async ({ paths }) => {
      const read = await Promise.all(paths.map(async (raw) => {
        const path = normalizePath(raw);
        if (path === undefined) return { path: raw, error: invalidPathError(raw) };
        if (!mayTouch(path)) return { path, error: `Error: "${path}" can't be read here.` };
        const content = await current(path);
        return content === null ? { path, error: `Error: "${path}" not found.` } : { path, content };
      }));
      return { message: JSON.stringify(read) };
    }),
    tool("writeFiles", "Create or overwrite files by path, each with its complete content.", filesSchema, async ({ files }) => {
      const target = await writable(files.map(({ path }) => path));
      if ("error" in target) return { message: `${target.error} No files written.` };
      const notes: string[] = [];
      // A path listed twice is written once, with its last content.
      const contents = new Map(files.map(({ content }, index) => {
        const path = target.paths[index];
        const checked = checkPackageVersions(splitPath(path).name, content);
        notes.push(checked.note);
        return [path, checked.content] as const;
      }));
      return {
        message: `Wrote ${contents.size} file(s): ${[...contents.keys()].join(", ")}.` +
          syntaxErrorNote([...contents].map(([name, content]) => ({ name, content }))) + notes.join(""),
        contents: [...contents],
      };
    }),
    tool(
      "editFile",
      "Edit an existing file by replacing exact snippets. Each oldText must match exactly once (unless replaceAll); edits apply in order, and if any fails nothing is written.",
      editsSchema,
      async ({ path: raw, edits }) => {
        const target = await writable([raw]);
        if ("error" in target) return { message: target.error };
        const [path] = target.paths;
        const before = await current(path);
        if (before === null) return { message: `Error: "${path}" not found.` };
        const edited = applyEdits(before, edits);
        if ("error" in edited) return { message: `Error: ${edited.error} "${path}" was not changed.` };
        const { content, note } = checkPackageVersions(splitPath(path).name, edited.content);
        return { message: `File "${path}" edited successfully${syntaxErrorNote([{ name: path, content }])}${note}`, contents: [[path, content]] };
      },
    ),
    ...(supervised ? [] : [
      tool("deleteFiles", "Delete files from the project, each named by its path.", pathsSchema, async ({ paths: raws }) => {
        const target = await writable(raws, true);
        if ("error" in target) return { message: `${target.error} Nothing was deleted.` };
        for (const path of target.paths) {
          if ((await current(path)) === null) return { message: `Error: "${path}" not found. Nothing was deleted.` };
        }
        return { message: `Deleted ${target.paths.join(", ")}`, contents: target.paths.map((path) => [path, null]) };
      }),
    ]),
  ];
};
