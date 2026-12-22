import { promoKindOf } from "../ai-providers/catalog";
import type { RoutedCatalog } from "../ai-providers/platform";

/**
 * The catalog `plan` may run coding models from (stage 11c). Once billing is
 * rolled out (`restrictFree`), Free keeps one ordinary model, the default, and
 * Auto routes only to it. Promo models stay in: their own claim gates them.
 * Read the utility (title) model from the full catalog, not from this one.
 */
export function planCatalog(catalog: RoutedCatalog, plan: "free" | "pro", restrictFree: boolean): RoutedCatalog {
  if (!restrictFree || plan === "pro") return catalog;
  return {
    ...catalog,
    models: catalog.models.filter((model) => promoKindOf(model.access) || model.id === catalog.defaultModelId),
    autoModelIds: [catalog.defaultModelId],
  };
}
