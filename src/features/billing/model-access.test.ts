import { expect, it } from "vitest";
import { envCatalog } from "../ai-providers/platform";
import { planCatalog } from "./model-access";
import { billingRolloutEnabled } from "./server/dodo-config";

it.each(["openrouter", "openai", "anthropic", "groq"] as const)("limits Free to the %s default, at rollout only", (provider) => {
  const catalog = { ...envCatalog(provider), autoModelIds: ["other"] };
  expect(planCatalog(catalog, "free", false)).toBe(catalog);
  expect(planCatalog(catalog, "pro", true)).toBe(catalog);
  const free = planCatalog(catalog, "free", true);
  expect(free.models.map((m) => m.id)).toEqual([catalog.defaultModelId]);
  expect(free.autoModelIds).toEqual([catalog.defaultModelId]);
});

it("leaves promo models to their own claim", () => {
  const catalog = envCatalog("openrouter");
  const promoId = catalog.models.find((m) => m.id !== catalog.defaultModelId)!.id;
  const models = catalog.models.map((m) => (m.id === promoId ? { ...m, access: "promo_counted" as const } : m));
  expect(planCatalog({ ...catalog, models }, "free", true).models.map((m) => m.id).sort())
    .toEqual([catalog.defaultModelId, promoId].sort());
});

it("shares checkout's exact switch semantics", () => {
  for (const value of [undefined, "", "false", "TRUE", " true "]) expect(billingRolloutEnabled({ CODENAYA_BILLING_ENABLED: value })).toBe(false);
  expect(billingRolloutEnabled({ CODENAYA_BILLING_ENABLED: "true" })).toBe(true);
});
