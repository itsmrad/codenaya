import { describe, expect, it } from "vitest";

import { policyLimitTexts, policyModelRefusal } from "@/features/bots/server/run-policy";
import {
  ACCOUNT_DELETED_MESSAGE,
  PLATFORM_UNAVAILABLE_MESSAGE,
  SWARM_CREDIT_MESSAGE,
  platformCreditRefusal,
} from "@/features/billing/credits";
import { keyFailureMessage } from "@/features/ai-providers/server/resolve-run-model";
import { PROMO_REFUSAL_MESSAGES } from "@/features/promotions/github-promo";

import { LOST_RUN_MESSAGE } from "./agent-steps";
import {
  AGENT_FAILURE_MESSAGE,
  AI_NOT_CONFIGURED_MESSAGE,
  AI_UNAVAILABLE_UNCHANGED_MESSAGE,
  BUILD_FAILED_NOTE,
  BUILD_NOT_BUILT_NOTE,
  BUILD_UNVERIFIED_NOTE,
  DISPATCH_FAILED_MESSAGE,
  NO_ANSWER_MESSAGE,
  OUT_OF_CREDITS_REPLY,
  RUN_IMAGES_REFUSED_MESSAGE,
  refusedRunReply,
} from "./failed-run-reply";
import { endingOf, endingOfReply, refusalEnding } from "./run-ending";

const view = { plan: "free", platformAllowed: true, creditsLeft: 0, dayLeft: null, freeRemaining: 0, paidCreditsRemaining: 0, debt: 0 } as const;
const policy = { name: "Tidy", instructions: "", toolNames: [], skillKeys: [], connectionIds: [], reservedCredits: 5 };
const botModel = (codingId: string, source: "platform" | "promo") =>
  policyModelRefusal(policy, { modelId: "m" }, { codingModel: { id: codingId, label: "M" }, metering: { source, coding: {} as never } })!;

describe("refusalEnding", () => {
  it.each([
    // First: it ends with the same sentence as a key's failure.
    ["pictures the model can't read", RUN_IMAGES_REFUSED_MESSAGE, "refused"],
    ["a rejected key", keyFailureMessage("Your Work key was rejected by the provider."), "key"],
    ["a hold", PLATFORM_UNAVAILABLE_MESSAGE, "account"],
    ["a hold, by the balance", platformCreditRefusal({ ...view, platformAllowed: false })!, "account"],
    ["a deleted account", ACCOUNT_DELETED_MESSAGE, "account"],
    ["no credits this month", platformCreditRefusal(view)!, "credits"],
    ["no credits on a paid plan", platformCreditRefusal({ ...view, plan: "pro" })!, "credits"],
    ["no credits today", platformCreditRefusal({ ...view, dayLeft: 0, freeRemaining: 50 })!, "credits"],
    ["too few for the model", platformCreditRefusal({ ...view, creditsLeft: 3 }, 18)!, "credits"],
    ["too few, and no cheaper model", platformCreditRefusal({ ...view, creditsLeft: 3 }, 18, false)!, "credits"],
    ["too few for a swarm", SWARM_CREDIT_MESSAGE, "credits"],
    ["a model outside the plan", "This model isn't available on your plan. Pick another model or use your own key.", "refused"],
    ["a promo model without a claim", PROMO_REFUSAL_MESSAGES.not_claimed, "refused"],
    ["a bot's model that is gone", botModel("other", "platform"), "refused"],
    ["a bot's model that became a promo", botModel("m", "promo"), "refused"],
    ["a second swarm", "Another swarm is already underway. Let it finish or stop it before starting a new one.", "error"],
    ["a stopped bot", "This run was stopped.", "error"],
    ["a project that is gone", "Project not found", "error"],
    ["platform AI without a key", AI_NOT_CONFIGURED_MESSAGE, "key"],
    ["the same before anything was changed", AI_UNAVAILABLE_UNCHANGED_MESSAGE, "key"],
    ["the same, as stored before", "Codenaya AI isn't available right now. Try again later, or add your own key in Settings → AI providers.", "key"],
  ])("%s", (_, reason, ending) => {
    expect(refusalEnding(reason)).toBe(ending);
    // The stored reply tells the same, for a row without `ending`.
    expect(endingOfReply(refusedRunReply(reason))).toBe(ending);
  });
});

describe("endingOfReply", () => {
  it.each([
    ["a crash", AGENT_FAILURE_MESSAGE, "error"],
    ["a lost run", LOST_RUN_MESSAGE, "error"],
    ["a run that never started", DISPATCH_FAILED_MESSAGE, "error"],
    ["no answer twice", NO_ANSWER_MESSAGE, "error"],
    ["out of credits", `Half done.\n\n${OUT_OF_CREDITS_REPLY}`, "credits"],
    ["out of credits before the build was checked", `Half done.\n\n${OUT_OF_CREDITS_REPLY}\n\n${BUILD_UNVERIFIED_NOTE}`, "credits"],
    ["a failed build", `Built it.\n\n${BUILD_FAILED_NOTE}`, "build_failed"],
    [
      "a failed build, in the words stored before",
      "Built it.\n\n**Build check:** The build still has errors after the fix attempts this run allows, so the preview may not work yet. Ask me to fix the build errors to try again.",
      "build_failed",
    ],
    ["an unchecked build", `Built it.\n\n${BUILD_UNVERIFIED_NOTE}`, "build_unverified"],
    ["an app that can't be built here", `Built it.\n\n${BUILD_NOT_BUILT_NOTE}`, "build_unverified"],
    [
      "a failed build, in the words before these",
      "Built it.\n\n**Build check:** The check still finds errors after the fix attempts this run allows, so the preview may not work yet. Ask me to fix them to try again.",
      "build_failed",
    ],
    [
      "an unchecked build, in the words stored before",
      "Built it.\n\n**Build check:** The build was not verified after the last changes, so the preview may not work yet. Ask me to check the build to verify it.",
      "build_unverified",
    ],
    [
      "an app that can't be built here, in the words stored before",
      "Built it.\n\n**Build check:** Static checks passed, but the app could not be built here, so it has not been verified. Check the preview before relying on it.",
      "build_unverified",
    ],
    ["an answer", "Built it. Pick another model if you like.", undefined],
    ["a bot at its own limit", `Half done.\n\n${policyLimitTexts(policy, 5)!.reply}`, undefined],
  ])("%s", (_, content, ending) => {
    expect(endingOfReply(content)).toBe(ending);
  });
});

describe("endingOf", () => {
  const failed = { content: AGENT_FAILURE_MESSAGE, status: "completed" as const };

  it("goes by the stored ending, else by the text", () => {
    expect(endingOf({ ...failed, ending: "undone" })).toBe("undone");
    expect(endingOf({ content: "Half of it.", status: "completed", ending: "step_limit" })).toBe("step_limit");
    expect(endingOf(failed)).toBe("error");
    // A completed reply from before there was a status.
    expect(endingOf({ content: AGENT_FAILURE_MESSAGE })).toBe("error");
  });

  it("has none for a run that goes on, was stopped, or went in circles, unless it was undone", () => {
    expect(endingOf({ ...failed, status: "processing" })).toBeUndefined();
    expect(endingOf({ ...failed, status: "cancelled" })).toBeUndefined();
    expect(endingOf({ content: `Stuck.\n\n${BUILD_FAILED_NOTE}`, status: "completed", stuck: { reason: "repeated-error" } })).toBeUndefined();
    expect(endingOf({ content: "", status: "cancelled", ending: "undone" })).toBe("undone");
  });
});
