import { convex } from "@/lib/convex-client";
import { getAppError } from "@/lib/convex-error";

import { api } from "../../../../../convex/_generated/api";
import { Id } from "../../../../../convex/_generated/dataModel";
import { folderEnsurer, folderPaths, getProjectFiles, indexProjectFiles, lockedPathError, splitPath, type ProjectIndex } from "./paths";

export interface ScaffoldToolOptions {
  projectId: Id<"projects">;
  internalKey: string;
  messageId?: Id<"messages">;
}

/** Writes a starter into the project, keeping every file that exists, and returns the scaffold tool's result. */
export const writeStarter = async (
  { projectId, internalKey, messageId }: ScaffoldToolOptions,
  { starter, title, name, next, upgrade }: {
    starter: ReadonlyArray<{ path: string; content: string }>;
    /** As in "Scaffolded the ... starter". */
    title: string;
    name: string;
    /** What the agent does with a finished starter. */
    next: string;
    /** Brings kept files up to date; returns a line per change. */
    upgrade?: (index: ProjectIndex, kept: string[]) => Promise<string[]>;
  },
) => {
  const index = indexProjectFiles(await getProjectFiles(internalKey, projectId));
  const ensureFolder = folderEnsurer(internalKey, projectId, folderPaths(index), messageId);

  const byDir = new Map<string, { name: string; content: string }[]>();
  const locked: string[] = [];
  // A starter file a lock keeps out of the project: the starter is incomplete (#548).
  let blocked = false;
  for (const file of starter) {
    // Skipped before any write, so no folder is made inside a locked one (#307).
    if (lockedPathError(index, file.path)) {
      locked.push(file.path);
      blocked ||= !index.byPath.get(file.path)?.file;
      continue;
    }
    const { dir, name } = splitPath(file.path);
    byDir.set(dir, [...(byDir.get(dir) ?? []), { name, content: file.content }]);
  }

  const created: string[] = [];
  const kept: string[] = [];
  // Root last: the preview starts booting once package.json exists, so
  // it must land with (not before) the files the starter references (#254).
  const batches = [...byDir].sort(([a], [b]) => Number(a === "") - Number(b === ""));
  let heldBack: string[] = [];
  for (const [dir, files] of batches) {
    if (dir === "" && blocked) {
      heldBack = files.map((file) => file.name);
      break;
    }
    let parentId;
    try {
      parentId = await ensureFolder(dir);
    } catch (error) {
      // A folder locked after the snapshot also refuses the folders inside it (#548).
      if (getAppError(error)?.code !== "FORBIDDEN") throw error;
      locked.push(...files.map((file) => `${dir}/${file.name}`));
      blocked = true;
      continue;
    }
    const results = await convex.mutation(api.system.createFiles, {
      messageId,
      internalKey,
      projectId,
      parentId,
      files,
    });
    for (const result of results) {
      const path = dir ? `${dir}/${result.name}` : result.name;
      if (!result.error) created.push(path);
      else if (result.fileId) kept.push(path);
      else {
        // Refused with no file: its folder was locked after the snapshot (#548).
        locked.push(path);
        blocked = true;
      }
    }
  }

  // An "Error" result, so the run doesn't count it as a finished starter (#548).
  return [
    blocked
      ? `Error: Incomplete scaffold. Locks kept starter files out${heldBack.length > 0 ? `, so ${heldBack.join(", ")} were not written either and the preview won't start` : ""}. Created: ${created.join(", ") || "nothing"}.`
      : `Scaffolded the ${title} starter. Created: ${created.join(", ") || "nothing"}.`,
    kept.length > 0 ? `Kept existing: ${kept.join(", ")}.` : "",
    // Not when blocked: an incomplete starter must not get a package.json bump and reinstall.
    ...(blocked || !upgrade ? [] : await upgrade(index, kept)),
    locked.length > 0 ? `Not written, locked by the user: ${locked.join(", ")}. Don't modify them.` : "",
    blocked ? `Tell the user the ${name} starter needs these paths unlocked.` : next,
  ]
    .filter(Boolean)
    .join("\n");
};
