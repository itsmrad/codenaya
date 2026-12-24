import { buildPathIndex } from "@/features/conversations/agent-steps";
import { isSafeProjectPath } from "@/features/conversations/inngest/tools/check-build";
import { convex } from "@/lib/convex-client";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { COPY_BINARIES_MS, copyBinaries } from "../utils/copy-binaries";
import { WORK_DIR } from "./project-sandbox";
import type { Sandbox } from "./provider/types";
import { boundedTimeout } from "./stream-budget";

/**
 * Writes the project's binary files into the sandbox, all of them or only
 * `paths`, and returns the paths that were written. The download URLs come from
 * Convex, never from the browser. The caller checks who owns the project.
 */
export const writeProjectBinaries = async (
  sandbox: Sandbox,
  projectId: Id<"projects">,
  internalKey: string,
  paths?: string[],
): Promise<string[]> => {
  const only = paths && new Set(paths);
  const rows = await convex.query(api.files.getBuildFiles, { internalKey, projectId });
  const pathOf = buildPathIndex(rows);
  const binaries = rows.flatMap((row) => {
    const path = row.type === "file" ? pathOf(row._id) : undefined;
    if (!path || !row.storageUrl || !isSafeProjectPath(path) || (only && !only.has(path))) return [];
    return [{ path, url: row.storageUrl }];
  });
  const deadline = Date.now() + COPY_BINARIES_MS;
  return await copyBinaries(binaries, (path, data) =>
    sandbox.writeFiles([{ path: `${WORK_DIR}/${path}`, data }], {
      requestTimeoutMs: boundedTimeout(COPY_BINARIES_MS, deadline - Date.now()),
    }),
  );
};
