import { accountAvailability } from "@/features/billing/entitlement";
import type { CreditUsage } from "@/features/billing/credits";
import { getFunctionName } from "convex/server";

/**
 * For tests that stub `convex.query`: answers the catalog read
 * (`platformCatalog`) with null, so runs use the env provider's curated
 * catalog as before the admin saves one, unless `saved` returns a catalog.
 * The send's credit read (`credits`, ADR 0011) answers a fresh account (null)
 * unless `account` returns one.
 * Every other query goes to `query`, so existing call orders and expectations stay.
 */
export const withEnvPlatform =
  (query: (...args: never[]) => unknown, saved?: () => unknown, account?: () => unknown) =>
  async (ref: Parameters<typeof getFunctionName>[0], args: unknown) => {
    const name = getFunctionName(ref);
    if (name === "platformCatalog:getForServer") return saved?.() ?? null;
    if (name === "credits:getForServer") return account?.() ?? null;
    return (query as (ref: unknown, args: unknown) => unknown)(ref, args);
  };

/**
 * The existing entitlement reader is a read-only mutation; keep writes separately observable.
 * So is the gate's `startModelCall`: it answers for a reply still processing, unless `reply`
 * (called with its arguments) returns another.
 */
export const withEntitlement = (
  mutation: (...args: never[]) => unknown, account?: () => unknown, view?: (args: unknown) => unknown, reply?: (args: unknown) => unknown,
) => async (ref: Parameters<typeof getFunctionName>[0], args: unknown) => {
  if (getFunctionName(ref) === "credits:startModelCall") {
    const message = (reply ? reply(args) : { status: "processing" }) as { status: string } | null;
    const isTitle = (args as { part?: "title" }).part === "title";
    return { running: message?.status === "processing" || (isTitle && message?.status === "completed") };
  }
  if (getFunctionName(ref) === "billingEntitlement:getForServer") return view?.(args) ?? accountAvailability({
    account: (account?.() ?? null) as CreditUsage | null, enabled: false, periodLots: [], activeLots: [], debt: 0, deleted: false, held: false,
  }, Date.now());
  return (mutation as (ref: unknown, args: unknown) => unknown)(ref, args);
};

/** A saved catalog of one priced model, $1 per million tokens. The env catalog has no prices, and a bot can't run without one. */
export const PRICED_CATALOG = {
  models: [{
    id: "x-ai/grok-4.7", name: "Grok", vendor: "x", provider: "openrouter", providerModelId: "x-ai/grok-4.7", vision: false,
    tools: "reported", access: "everyone", hidden: false, pricing: { mode: "blended", usdPerMTok: 1 },
  }],
  defaultModelId: "x-ai/grok-4.7", utilityModelId: "x-ai/grok-4.7",
};

/** What `claimExecution` answers a bot's run on that model. */
export const BOT_ADMISSION = { allowed: true, limit: 5, runModel: { modelId: "x-ai/grok-4.7", label: "Grok" } };
