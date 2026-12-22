import { v } from "convex/values";

import { query } from "./_generated/server";
import { verifyAuth } from "./auth";
import { entitlementViewValidator, readAccountEntitlement } from "./billingEntitlement";

/**
 * The caller's own entitlement view for the Billing tab. `now` comes from the
 * client's clock (a query can't read one) and only shapes this display:
 * authorization reads the same view on the server's clock.
 */
export const mine = query({
  args: { now: v.number() },
  returns: entitlementViewValidator,
  handler: async (ctx, { now }) => {
    const identity = await verifyAuth(ctx);
    // Consistent mode, as the send gates require: never show credits they would refuse.
    return await readAccountEntitlement(ctx, identity.subject, now, true);
  },
});
