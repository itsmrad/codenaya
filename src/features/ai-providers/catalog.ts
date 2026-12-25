import type { Infer } from "convex/values";

import type {
  catalogModelValidator,
  modelAccessValidator,
  modelPricingValidator,
} from "../../../convex/schema";

/**
 * The platform model catalog (ADR 0010): each model names the provider route
 * that serves it and its price. Pure and client-safe: Convex validates with
 * it, the server resolves runs with it, the pickers and /admin render it.
 */

export type CatalogModel = Infer<typeof catalogModelValidator>;
export type ModelPricing = Infer<typeof modelPricingValidator>;
export type ModelAccess = Infer<typeof modelAccessValidator>;

/** What users' pickers get: no provider route (`platformCatalog.getForUsers`). */
export type PublicCatalogModel = Pick<
  CatalogModel,
  "id" | "name" | "vendor" | "vision" | "contextLength" | "access"
> &
  Partial<Pick<CatalogModel, "pricing">> & {
    /** Its provider lets us choose how hard it thinks (`thinking-effort.ts`). */
    effort?: boolean;
  };

/**
 * Input tokens weighed against output in a blended price: agent runs read far
 * more than they write. The usual 3:1 mix, e.g. $4 in / $20 out → $8.
 */
export const BLEND_INPUT_WEIGHT = 3;

/** One USD-per-1M-tokens number from separate input and output prices. */
export const blendPrices = (inputUsdPerMTok: number, outputUsdPerMTok: number) =>
  (BLEND_INPUT_WEIGHT * inputUsdPerMTok + outputUsdPerMTok) / (BLEND_INPUT_WEIGHT + 1);

/** A route's price as one number, whatever its mode: what /admin shows by default. */
export const blendedUsdPerMTok = (pricing: ModelPricing) =>
  pricing.mode === "blended"
    ? pricing.usdPerMTok
    : blendPrices(pricing.inputUsdPerMTok, pricing.outputUsdPerMTok);

/** The promo run kind a model's access takes, or null for everyone's models. */
export const promoKindOf = (access: ModelAccess) => {
  if (access === "promo_counted") return "opus" as const;
  if (access === "promo_unlimited") return "sonnet" as const;
  return null;
};

/**
 * The catalog models a user may pick: everyone's, never hidden ones. The GitHub
 * promotion (ADR 0009) ended, so promo models stay in /admin only.
 */
export const pickableModels = <M extends Pick<CatalogModel, "access"> & { hidden?: boolean }>(
  models: readonly M[],
): M[] => models.filter((model) => !model.hidden && model.access === "everyone");

/** The ids of promo models, so a saved pick of one can be switched with a notice. */
export const promoModelIds = (models: readonly Pick<CatalogModel, "id" | "access">[]) =>
  models.filter((model) => promoKindOf(model.access)).map((model) => model.id);
