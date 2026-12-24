import { sealProviderKey } from "@/features/ai-providers/server/sealed-key";
import { getOwnedConnection, replaceConnectionKey } from "@/features/sandbox-preview/server/connected-accounts";
import { connectionRoute, KEY_TEST_TIMEOUT_MS, newKeyBody, readBody, RouteFailure } from "@/features/sandbox-preview/server/connection-route";
import { testE2bKey } from "@/features/sandbox-preview/server/provider/e2b";
import { SANDBOX_REPLACE_KEY_RATE_LIMIT } from "@/lib/rate-limit";

/** Stopping everything on the account takes up to a minute, after the new key's test. */
export const maxDuration = 120;

/**
 * PUT /api/sandbox-connections/:id/key
 *
 * Replaces the key once E2B takes the new one and everything started with the old one is stopped.
 * The connection then isn't ready until the user builds again, since the new key may open another account.
 */
export const PUT = (request: Request, { params }: { params: Promise<{ id: string }> }) =>
  connectionRoute(request, { limit: SANDBOX_REPLACE_KEY_RATE_LIMIT }, async (caller) => {
    const { apiKey } = await readBody(request, newKeyBody);
    const connectionId = (await params).id;
    // Before the test, so an id that isn't the user's gets a 404 whatever the key.
    if (!(await getOwnedConnection({ provider: "e2b", account: connectionId }, caller.userId))) throw new RouteFailure("not_found");

    await testE2bKey(apiKey, { requestTimeoutMs: KEY_TEST_TIMEOUT_MS });
    const result = await replaceConnectionKey({ ...caller, connectionId, key: await sealProviderKey(apiKey, "sandboxConnections") });
    if (result !== "replaced") throw new RouteFailure(result);
    return {};
  });
