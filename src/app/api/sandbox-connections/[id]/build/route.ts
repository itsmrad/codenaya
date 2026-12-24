import { connectionRoute, RouteFailure } from "@/features/sandbox-preview/server/connection-route";
import { startTemplateBuild } from "@/features/sandbox-preview/server/template-build";
import { SANDBOX_BUILD_RATE_LIMIT } from "@/lib/rate-limit";

/**
 * POST /api/sandbox-connections/:id/build
 *
 * The user's press on "build": E2B bills them for the build and the template's storage, so nothing
 * else may start one. `state` is "started", "building" when one is under way, or "ready" when the
 * account already has this recipe's template. Progress is in the connection's `build` (Convex `list`).
 */
export const POST = (request: Request, { params }: { params: Promise<{ id: string }> }) =>
  connectionRoute(request, { limit: SANDBOX_BUILD_RATE_LIMIT }, async ({ userId }) => {
    const state = await startTemplateBuild({ userId, connectionId: (await params).id });
    if (state === "not_found" || state === "not_started") throw new RouteFailure(state);
    return { state };
  });
