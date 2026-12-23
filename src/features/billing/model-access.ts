import { promoKindOf } from "../ai-providers/catalog";
import type { RoutedCatalog, RoutedModel } from "../ai-providers/platform";

/** The parts of a catalog plan access reads: the server's routed one, or the pickers' public one. */
type PlanCatalog = Pick<RoutedCatalog, "defaultModelId" | "autoModelIds"> & {
  models: readonly Pick<RoutedModel, "id" | "access">[];
};

/**
 * The catalog `plan` may run coding models from (stage 11c). Once billing is
 * rolled out (`restrictFree`), Free keeps one ordinary model, the default, and
 * Auto routes only to it. Promo models stay in: their own claim gates them.
 * Read the utility (title) model from the full catalog, not from this one.
 */
export function planCatalog<C extends PlanCatalog>(catalog: C, plan: "free" | "pro", restrictFree: boolean): C {
  if (!restrictFree || plan === "pro") return catalog;
  return {
    ...catalog,
    models: catalog.models.filter((model) => promoKindOf(model.access) || model.id === catalog.defaultModelId),
    autoModelIds: [catalog.defaultModelId],
  };
}
