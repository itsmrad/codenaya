import { sealProviderKey } from "@/features/ai-providers/server/sealed-key";
import { connectBody, connectionRoute, KEY_TEST_TIMEOUT_MS, readBody } from "@/features/sandbox-preview/server/connection-route";
import { testE2bKey } from "@/features/sandbox-preview/server/provider/e2b";
import { convex } from "@/lib/convex-client";
import { SANDBOX_CONNECT_RATE_LIMIT } from "@/lib/rate-limit";

import { api } from "../../../../convex/_generated/api";

/**
 * POST /api/sandbox-connections
 *
 * Saves the user's own E2B account once E2B takes the key. It has no template yet, so it isn't
 * ready to run projects: the user starts that build themselves, because E2B bills them for it.
 */
export const POST = (request: Request) =>
  connectionRoute(request, { limit: SANDBOX_CONNECT_RATE_LIMIT }, async ({ userId, internalKey }) => {
    const { provider, apiKey, label } = await readBody(request, connectBody);
    await testE2bKey(apiKey, { requestTimeoutMs: KEY_TEST_TIMEOUT_MS });
    const connectionId = await convex.mutation(api.sandboxConnections.create, {
      internalKey, userId, provider, label: label || "E2B", ...(await sealProviderKey(apiKey, "sandboxConnections")),
    });
    return { connectionId };
  });
