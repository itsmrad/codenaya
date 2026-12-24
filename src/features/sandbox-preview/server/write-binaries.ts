import { buildPathIndex } from "@/features/conversations/agent-steps";
import { convex } from "@/lib/convex-client";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { WORK_DIR } from "./project-sandbox";
import type { Sandbox } from "./provider/types";

const FETCH_MS = 30_000;

/** Writes the project's binary files into the sandbox, the same way a repair build does. */
export const writeProjectBinaries = async (
  sandbox: Sandbox,
  projectId: Id<"projects">,
  internalKey: string,
) => {
  const rows = await convex.query(api.files.getBuildFiles, { internalKey, projectId });
  const pathOf = buildPathIndex(rows);
  const binaries = rows.flatMap((row) => {
    const path = row.type === "file" ? pathOf(row._id) : undefined;
    return path && row.storageUrl ? [{ path, url: row.storageUrl }] : [];
  });
  if (binaries.length === 0) return;
  const written: { path: string; data: ArrayBuffer }[] = [];
  for (const { path, url } of binaries) {
    const response = await fetch(url, { signal: AbortSignal.timeout(FETCH_MS) });
    if (!response.ok) continue;
    written.push({ path: `${WORK_DIR}/${path}`, data: await response.arrayBuffer() });
  }
  if (written.length > 0) await sandbox.writeFiles(written);
};
