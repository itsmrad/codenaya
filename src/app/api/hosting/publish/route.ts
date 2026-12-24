import { z } from "zod";

import { requireOwnedProject } from "@/features/projects/server/require-owned-project";
import { HostingFailure, hostingRoute } from "@/features/share/server/hosting-route";
import { publishSite } from "@/features/share/server/publish-site";
import { MAX_FINDINGS } from "@/features/share/share-findings";
import { HOSTING_PUBLISH_RATE_LIMIT } from "@/lib/rate-limit";

export const maxDuration = 300;

const schema = z.object({
  projectId: z.string(),
  name: z.string().max(100).optional(),
  sendSecrets: z.boolean(),
  acceptedFindings: z
    .object({ ids: z.array(z.string().max(64)).max(2 * MAX_FINDINGS), tooLarge: z.boolean() })
    .optional(),
});

/** POST /api/hosting/publish: puts the project online in its owner's Vercel account, or updates it. */
export const POST = (request: Request) =>
  hostingRoute(request, { limit: HOSTING_PUBLISH_RATE_LIMIT, schema }, async (caller, { projectId, name, sendSecrets, acceptedFindings }) => {
    const { found: project } = await requireOwnedProject({ ...caller, projectId });
    if (!project) throw new HostingFailure("not_found");
    await publishSite({ ...caller, project, name, sendSecrets, accepted: acceptedFindings });
    return { status: "building" };
  });
