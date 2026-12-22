import { convex } from "@/lib/convex-client";
import { api } from "../../../../convex/_generated/api";

/**
 * The app server's one entitlement read for authorization. The clock is
 * Convex's, inconsistent paid markers are refused, and a failed read throws:
 * callers must never carry on without an answer.
 */
export const readPlatformPermission = (args: { internalKey: string; userId: string }) =>
  convex.mutation(api.billingEntitlement.getForServer, { ...args, requireConsistentMode: true });
