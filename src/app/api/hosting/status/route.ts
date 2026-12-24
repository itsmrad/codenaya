import { z } from "zod";

import { requireOwnedProject } from "@/features/projects/server/require-owned-project";
import { HostingFailure, hostingRoute } from "@/features/share/server/hosting-route";
import { refreshSite } from "@/features/share/server/publish-site";
import { HOSTING_STATUS_RATE_LIMIT } from "@/lib/rate-limit";

const schema = z.object({ projectId: z.string() });

/** POST /api/hosting/status: records how the build goes. The window reads the result from Convex. */
export const POST = (request: Request) =>
  hostingRoute(request, { limit: HOSTING_STATUS_RATE_LIMIT, schema }, async (caller, { projectId }) => {
    const { found: project } = await requireOwnedProject({ ...caller, projectId });
    if (!project) throw new HostingFailure("not_found");
    await refreshSite({ ...caller, projectId: project._id });
    return {};
  });
