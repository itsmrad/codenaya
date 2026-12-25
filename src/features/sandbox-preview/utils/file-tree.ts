// Relative: the mobile app imports this file, and Metro has no "@/" alias.
import { normalizePath } from "../../conversations/agent-steps";
import type { Doc, Id } from "../../../../convex/_generated/dataModel";

type FileDoc = Doc<"files"> & { storageUrl?: string | null };

/**
 * Get full path for a file by traversing parent chain
 */
export const getFilePath = (
  file: FileDoc,
  filesMap: Map<Id<"files">, FileDoc>
): string => {
  const parts: string[] = [file.name];
  let parentId = file.parentId;

  while (parentId) {
    const parent = filesMap.get(parentId);
    if (!parent) break;
    parts.unshift(parent.name);
    parentId = parent.parentId;
  }

  return parts.join("/");
};

/** Whether the project has a root package.json, i.e. something to boot. */
export const hasRootPackageJson = (files: FileDoc[]) =>
  files.some(
    (file) => file.type === "file" && !file.parentId && file.name === "package.json",
  );

/** Whether a page still has the "App" heading every starter comes with: nothing of the user's to show yet. */
export const hasStarterPage = (files: readonly { content?: string }[]) =>
  files.some((file) => file.content?.includes('tracking-tight">App</h1>') || file.content?.includes("colors.text }]}>App</Text>"));

/** A project's files are seeded in one transaction with it, and no agent writes this soon after. */
const SEEDED_WITHIN_MS = 1000;

/** Whether nothing has been written since the project was made from a starter. */
export const isUntouchedStarter = (files: readonly FileDoc[], projectCreatedAt: number) =>
  hasStarterPage(files) && files.every((file) => file.updatedAt - projectCreatedAt < SEEDED_WITHIN_MS);

/**
 * Convert flat Convex files to a flat list of { path, content } for E2B.
 * Only includes text files (skips folders and binary/storage files).
 */
export const buildFlatFileList = (
  files: FileDoc[]
): { path: string; content: string }[] => {
  const filesMap = new Map(files.map((f) => [f._id, f]));
  const result: { path: string; content: string }[] = [];

  for (const file of files) {
    // Skip folders and binary files
    if (file.type !== "file" || file.storageId || file.content === undefined) {
      continue;
    }

    const path = getFilePath(file, filesMap);
    result.push({ path, content: file.content });
  }

  return result;
};

/** Binary project files with a download URL, for the preview. */
export const buildBinaryFileList = (
  files: FileDoc[],
): { path: string; url: string }[] => {
  const filesMap = new Map(files.map((f) => [f._id, f]));
  const result: { path: string; url: string }[] = [];
  for (const file of files) {
    if (file.type !== "file" || !file.storageId || !file.storageUrl) continue;
    const path = getFilePath(file, filesMap);
    // The server never writes such a path (`isSafeProjectPath`), so asking on every sync is no use.
    if (!isRemovablePath(path) || path.includes("\\")) continue;
    result.push({ path, url: file.storageUrl });
  }
  return result;
};

/**
 * Entries whose content differs from what the sandbox already has.
 *
 * Rewriting an unchanged file is not harmless: Vite restarts its dev server
 * whenever its config or a `.env` file is written, which rotates the HMR token
 * and leaves an already-open preview unable to reconnect (#146).
 */
export const getChangedFiles = (
  files: { path: string; content: string }[],
  synced: ReadonlyMap<string, string | undefined>
): { path: string; content: string }[] =>
  files.filter((file) => synced.get(file.path) !== file.content);

/** A project file path safe to delete: relative, canonical and on one line. */
export const isRemovablePath = (path: string) =>
  path.length <= 4096 && !/[\n\0]/.test(path) && normalizePath(path) === path;

/** Paths synced earlier that the project no longer has: deleted or renamed files. */
export const getRemovedPaths = (
  files: { path: string }[],
  synced: { keys(): Iterable<string> }
): string[] => {
  const present = new Set(files.map((file) => file.path));
  return [...synced.keys()].filter((path) => !present.has(path) && isRemovablePath(path));
};
