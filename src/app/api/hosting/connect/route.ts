import { z } from "zod";

import { sealProviderKey } from "@/features/ai-providers/server/sealed-key";
import { HostingFailure, hostingRoute } from "@/features/share/server/hosting-route";
import { readAccount } from "@/features/share/server/vercel";
import { convex } from "@/lib/convex-client";
import { HOSTING_CONNECT_RATE_LIMIT } from "@/lib/rate-limit";

import { api } from "../../../../../convex/_generated/api";

const schema = z.object({
  // Only what a header can carry: fetch would quote the rest in its error.
  token: z.string().trim().max(1000).regex(/^[\x21-\x7e]+$/),
  teamId: z.string().max(100).optional(),
});

/**
 * POST /api/hosting/connect
 *
 * Tests the user's own Vercel token and saves it sealed. With several teams and none
 * chosen, answers with the `teams` to choose from and saves nothing.
 */
export const POST = (request: Request) =>
  hostingRoute(request, { limit: HOSTING_CONNECT_RATE_LIMIT, schema }, async ({ userId, internalKey }, { token, teamId }) => {
    const { teams, ...user } = await readAccount(token);
    if (teams.length > 1 && !teamId) return { teams };
    const team = teamId ? teams.find(({ id }) => id === teamId) : teams[0];
    if (teamId && !team) throw new HostingFailure("not_allowed");
    await convex.mutation(api.hosting.connect, {
      internalKey,
      userId,
      accountId: team?.id ?? user.userId,
      accountName: team?.name ?? user.username,
      teamId: team?.id,
      ...(await sealProviderKey(token, "hostingConnections")),
    });
    return { connected: true };
  });
