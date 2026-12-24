import { getOwnedConnection, openConnection } from "@/features/sandbox-preview/server/connected-accounts";
import { connectionRoute, KEY_TEST_TIMEOUT_MS, RouteFailure } from "@/features/sandbox-preview/server/connection-route";
import { SandboxKeyRejectedError } from "@/features/sandbox-preview/server/provider/types";
import { convex } from "@/lib/convex-client";
import { SANDBOX_TEST_RATE_LIMIT } from "@/lib/rate-limit";

import { api } from "../../../../../../convex/_generated/api";

/**
 * POST /api/sandbox-connections/:id/test
 *
 * Tests the saved key with one free request, and records the result only when it is about the key:
 * E2B took it or refused it. A blocked account, a limit or no answer says nothing about the key.
 */
export const POST = (request: Request, { params }: { params: Promise<{ id: string }> }) =>
  connectionRoute(request, { limit: SANDBOX_TEST_RATE_LIMIT }, async ({ userId, internalKey }) => {
    const row = await getOwnedConnection({ provider: "e2b", account: (await params).id }, userId);
    if (!row) throw new RouteFailure("not_found");

    const tested = { internalKey, userId, connectionId: row._id, secretRef: row.secretRef };
    try {
      await (await openConnection(row)).list({ limit: 1, requestTimeoutMs: KEY_TEST_TIMEOUT_MS });
    } catch (error) {
      if (error instanceof SandboxKeyRejectedError) {
        await convex.mutation(api.sandboxConnections.markTested, { ...tested, status: "invalid", errorCode: "key_rejected" });
      }
      throw error;
    }
    await convex.mutation(api.sandboxConnections.markTested, { ...tested, status: "active" });
    return {};
  });
