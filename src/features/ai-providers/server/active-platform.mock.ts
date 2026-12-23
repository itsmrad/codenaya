import { accountAvailability } from "@/features/billing/entitlement";
import type { CreditUsage } from "@/features/billing/credits";
import { getFunctionName } from "convex/server";

/**
 * For tests that stub `convex.query`: answers the catalog read
 * (`platformCatalog`) with null, so runs use the env provider's curated
 * catalog as before the admin saves one, unless `saved` returns a catalog.
 * The send's credit read (`credits`, ADR 0011) answers a fresh account (null)
 * unless `account` returns one. The inference gate's read of the run's reply
 * (`getMessageById`) answers one still processing, unless `reply` returns another.
 * Every other query goes to `query`, so existing call orders and expectations stay.
 */
export const withEnvPlatform =
  (query: (...args: never[]) => unknown, saved?: () => unknown, account?: () => unknown, reply?: () => unknown) =>
  async (ref: Parameters<typeof getFunctionName>[0], args: unknown) => {
    const name = getFunctionName(ref);
    if (name === "platformCatalog:getForServer") return saved?.() ?? null;
    if (name === "credits:getForServer") return account?.() ?? null;
    if (name === "system:getMessageById") return reply ? reply() : { status: "processing" };
    return (query as (ref: unknown, args: unknown) => unknown)(ref, args);
  };

/** The existing entitlement reader is a read-only mutation; keep writes separately observable. */
export const withEntitlement = (
  mutation: (...args: never[]) => unknown, account?: () => unknown, view?: (args: unknown) => unknown,
) => async (ref: Parameters<typeof getFunctionName>[0], args: unknown) => {
  if (getFunctionName(ref) === "billingEntitlement:getForServer") return view?.(args) ?? accountAvailability({
    account: (account?.() ?? null) as CreditUsage | null, enabled: false, periodLots: [], activeLots: [], debt: 0, deleted: false, held: false,
  }, Date.now());
  return (mutation as (ref: unknown, args: unknown) => unknown)(ref, args);
};
