import { INSUFFICIENT_CREDITS_CODE } from "@/features/billing/credits";
import { MODEL_LIMIT_CODE } from "@/features/billing/model-spend";
import { isPromoRefusalCode } from "@/features/promotions/github-promo";

import { GOAL_ACTIVE_CODE } from "./goal";

/**
 * Whether a send route refused before saving anything, with a message that
 * names the fix: platform AI has no key, Swarm is off, the plan leaves the
 * model out, a promo model can't run (ADR 0009), credits ran out (ADR 0011) or
 * the model hit its limit (ADR 0012), too many messages wait (ADR 0020), or the
 * project already has a goal. Callers show it and keep the draft.
 */
export const isSendRefusal = (code: string | undefined) =>
  code === "ai_not_configured" ||
  code === "swarm_disabled" ||
  code === "plan_model_unavailable" ||
  code === "queue_full" ||
  code === GOAL_ACTIVE_CODE ||
  code === INSUFFICIENT_CREDITS_CODE ||
  code === MODEL_LIMIT_CODE ||
  isPromoRefusalCode(code);
