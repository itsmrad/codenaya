import { requireOwnedProject } from "@/features/projects/server/require-owned-project";

import { activeSetup, type ProjectSetup } from "../utils/project-setup";
import { SHORT_CALL_MS } from "./dev-server";
import type { Sandbox } from "./provider/types";

/**
 * The saved setup of the project a preview was booted for. The project comes
 * from the tag the boot set on the sandbox, never from the request, and must
 * still be the caller's.
 */
export const sandboxSetup = async (sandbox: Sandbox, userId: string): Promise<ProjectSetup | undefined> => {
  const internalKey = process.env.CODENAYA_CONVEX_INTERNAL_KEY;
  if (!internalKey) return undefined;
  const { projectId } = (await sandbox.info({ requestTimeoutMs: SHORT_CALL_MS })).metadata;
  if (!projectId) return undefined;
  const { found: project } = await requireOwnedProject({ internalKey, userId, projectId });
  return activeSetup(project?.settings);
};
