import { removeConnection } from "@/features/sandbox-preview/server/connected-accounts";
import { connectionRoute } from "@/features/sandbox-preview/server/connection-route";
import { SANDBOX_REMOVE_RATE_LIMIT } from "@/lib/rate-limit";

/** Stopping everything on the account takes up to a minute. */
export const maxDuration = 120;

/**
 * DELETE /api/sandbox-connections/:id
 *
 * Takes the connection out of use at once. `notStopped` is how many of its sandboxes still run, or
 * null when E2B didn't say; the sweep keeps trying. Also works while users' accounts are off:
 * turning them off must not leave a user's key with us.
 */
export const DELETE = (request: Request, { params }: { params: Promise<{ id: string }> }) =>
  connectionRoute(request, { limit: SANDBOX_REMOVE_RATE_LIMIT, isCleanup: true }, async (caller) => ({
    notStopped: await removeConnection({ ...caller, connectionId: (await params).id }),
  }));
