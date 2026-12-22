import { expect, it } from "vitest";

import { isSendRefusal } from "./send-refusal";

it.each([
  "ai_not_configured",
  "swarm_disabled",
  "plan_model_unavailable",
  "insufficient_credits",
  "model_limit_reached",
])("shows the route's own message for %s", (code) => {
  expect(isSendRefusal(code)).toBe(true);
});

it.each([undefined, "dispatch_failed", "credential_detected"])("leaves %s to its own handling", (code) => {
  expect(isSendRefusal(code)).toBe(false);
});
