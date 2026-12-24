import { z } from "zod";
import { createTool } from "@inngest/agent-kit";

import { convex } from "@/lib/convex-client";

import { api } from "../../../../../convex/_generated/api";
import { Id } from "../../../../../convex/_generated/dataModel";
import { findProjectFile, getProjectFiles, indexProjectFiles, isSecretPath, lockedPathError, secretPathError } from "./paths";

interface DeleteFilesToolOptions {
  projectId: Id<"projects">;
  internalKey: string;
  messageId?: Id<"messages">;
}

// `fileIds` is not offered to the model; it reads tool calls made before #292.
const paramsSchema = z
  .object({
    paths: z.array(z.string()).optional(),
    fileIds: z.array(z.string()).optional(),
  })
  .refine(({ paths, fileIds }) => (paths ?? fileIds ?? []).length > 0, "Provide at least one path");

type DeleteRef = { path?: string; fileId?: string };

/** What a call names, or why it names nothing. */
export const deleteRefs = (params: unknown): { refs: DeleteRef[] } | { error: string } => {
  const parsed = paramsSchema.safeParse(params);
  if (!parsed.success) return { error: `Error: ${parsed.error.issues[0].message}` };
  const { paths, fileIds } = parsed.data;
  return { refs: paths ? paths.map((path) => ({ path })) : (fileIds ?? []).map((fileId) => ({ fileId })) };
};

/** Every file and folder `refs` name, or the error when any of them may not be deleted: one bad path deletes nothing. */
export const findDeletes = async (internalKey: string, projectId: Id<"projects">, refs: DeleteRef[]) => {
  const index = indexProjectFiles(await getProjectFiles(internalKey, projectId));
  const targets = [];
  for (const ref of refs) {
    const found = await findProjectFile(internalKey, projectId, index, ref);
    if ("error" in found) return { error: found.error };
    const locked = lockedPathError(index, found.path, true);
    if (locked) return { error: `Error: ${locked} Nothing was deleted.` };
    // A folder's delete would take its secret files with it.
    const secret = [...index.byPath.keys()].find((path) => path.startsWith(`${found.path}/`) && isSecretPath(path));
    if (secret) return { error: `${secretPathError(secret)} Nothing was deleted.` };
    targets.push(found);
  }
  return { index, targets };
};

export const createDeleteFilesTool = ({
  projectId,
  internalKey,
  messageId,
}: DeleteFilesToolOptions) => {
  return createTool({
    name: "deleteFiles",
    description:
      "Delete files or folders from the project. If deleting a folder, all contents will be deleted recursively.",
    parameters: z.object({
      paths: z
        .array(z.string())
        .describe('Project-relative paths of the files or folders to delete, like "src/old.tsx"'),
    }),
    handler: async (params, { step: toolStep }) => {
      const named = deleteRefs(params);
      if ("error" in named) return named.error;

      try {
        return await toolStep?.run("delete-files", async () => {
          const found = await findDeletes(internalKey, projectId, named.refs);
          if ("error" in found) return found.error;

          const results: string[] = [];
          for (const { file, path } of found.targets) {
            await convex.mutation(api.system.deleteFile, {
              messageId,
              internalKey,
              projectId,
              fileId: file._id,
            });

            results.push(`Deleted ${file.type} "${path}" successfully`);
          }

          return results.join("\n");
        });
      } catch (error) {
        return `Error deleting files: ${error instanceof Error ? error.message : "Unknown error"}`;
      }
    }
  });
};
