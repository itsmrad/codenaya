// @vitest-environment happy-dom
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Doc, Id } from "../../../../convex/_generated/dataModel";

vi.mock("convex/react", async (original) => ({
  ...(await original<object>()),
  useConvex: () => ({ subscribeToConnectionState: () => () => {}, connectionState: () => ({ isWebSocketConnected: true }) }),
  useQuery: () => undefined,
  useQueries: () => ({}),
  useMutation: () => () => undefined,
}));
vi.mock("next/link", () => ({
  default: ({ children, ...props }: { href: string; children: ReactNode }) => createElement("a", props, children),
}));
vi.mock("@/features/billing/hooks/use-billing-summary", () => ({ useBillingSummary: () => undefined }));
vi.mock("@/features/ai-providers/hooks/use-ai-providers", () => ({
  useAiProviderKeys: () => [],
  usePlatformModelsOrCatalog: () => ({
    defaultModelId: "opus",
    lockedModelIds: [],
    models: [{ id: "opus", name: "Claude Opus 5.5", vendor: "Anthropic" }],
  }),
}));

import { TooltipProvider } from "@/components/ui/tooltip";
import { keyFailureMessage } from "@/features/ai-providers/server/resolve-run-model";
import { PlanLimitsProvider } from "@/features/billing/components/plan-limits";
import { PLATFORM_UNAVAILABLE_MESSAGE, platformCreditRefusal } from "@/features/billing/credits";

import { type AgentStep, LOST_RUN_MESSAGE } from "../agent-steps";
import {
  AGENT_FAILURE_MESSAGE,
  AI_NOT_CONFIGURED_MESSAGE,
  BUILD_FAILED_NOTE,
  BUILD_NOT_BUILT_NOTE,
  BUILD_UNVERIFIED_NOTE,
  DISPATCH_FAILED_MESSAGE,
  NO_ANSWER_MESSAGE,
  OLD_BUILD_FAILED_NOTES,
  OLD_BUILD_NOT_BUILT_NOTE,
  OLD_BUILD_UNVERIFIED_NOTE,
  OUT_OF_CREDITS_REPLY,
  RUN_IMAGES_REFUSED_MESSAGE,
  refusedRunReply,
} from "../failed-run-reply";
import type { RunCredits } from "../hooks/use-resend";
import type { RunEnding } from "../run-ending";
import { useChatStore } from "../store/use-chat-store";
import { AgentModelSelect, openModelPicker } from "./agent-model-select";
import { AssistantMessage } from "./chat-message";

const projectId = "p1" as Id<"projects">;
const reply: Doc<"messages"> = {
  _id: "m1" as Id<"messages">, _creationTime: 0, projectId,
  conversationId: "c1" as Id<"conversations">, role: "assistant", content: "", status: "completed", steps: [],
};
const noCredits = platformCreditRefusal(
  { plan: "free", platformAllowed: true, creditsLeft: 0, dayLeft: null, freeRemaining: 0, paidCreditsRemaining: 0, debt: 0 },
)!;

let root: Root;
let host: HTMLElement;
const onRetry = vi.fn<() => Promise<boolean>>();
const onContinue = vi.fn<() => Promise<boolean>>();
const onPickModel = vi.fn();
const wrote: AgentStep = {
  id: "s1", kind: "tool", tool: "writeFiles", targets: ["src/App.tsx"], status: "done", startedAt: 0,
};
const show = (message: Partial<Doc<"messages">>, { billing = true, ...props }: { billing?: boolean; isLast?: boolean; botChat?: boolean; continueDisabled?: boolean; credits?: RunCredits; forgotten?: boolean } = {}) => {
  const limits = {
    restrictFree: billing,
    children: createElement(AssistantMessage, {
      message: { ...reply, ...message },
      isLast: props.isLast ?? true,
      ...(props.botChat ? {} : { onRetry, onContinue, onPickModel, continueDisabled: props.continueDisabled, credits: props.credits, forgotten: props.forgotten }),
    }),
  };
  return act(async () => root.render(createElement(TooltipProvider, null, createElement(PlanLimitsProvider, limits))));
};
const card = () => host.querySelector<HTMLElement>('[role="group"][aria-label="How this run ended"]');
const action = () => card()!.querySelector<HTMLElement>("button, a")!;
const click = (element: HTMLElement) => act(async () => element.click());
const times = (part: string) => (host.textContent ?? "").split(part).length - 1;
const retryIcon = () => [...host.querySelectorAll("button")].filter((button) => button.textContent === "Retry");

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  onRetry.mockReset().mockResolvedValue(true);
  onContinue.mockReset().mockResolvedValue(true);
  onPickModel.mockReset();
  useChatStore.setState({ queuedMessage: null, sendPending: false });
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

interface Row {
  name: string;
  ending?: RunEnding;
  status?: "cancelled";
  content: string;
  says: string;
  button: string;
  href?: string;
  /** The reply's own text, which stays above the card. */
  keeps?: string;
  /** Replies from before `ending` was stored don't tell this one. */
  newOnly?: true;
}
const LIMIT_REPLY = "This run stopped because it reached this project's limit for one run (credits: 50).";
const rows: Row[] = [
  { name: "stopped", status: "cancelled", content: "", says: "This run was stopped.", button: "Try again" },
  { name: "crashed", ending: "error", content: AGENT_FAILURE_MESSAGE, says: "Something went wrong", button: "Try again" },
  { name: "lost", ending: "error", content: LOST_RUN_MESSAGE, says: LOST_RUN_MESSAGE, button: "Try again" },
  { name: "never started", ending: "error", content: DISPATCH_FAILED_MESSAGE, says: DISPATCH_FAILED_MESSAGE, button: "Try again" },
  { name: "no answer", ending: "error", content: NO_ANSWER_MESSAGE, says: NO_ANSWER_MESSAGE, button: "Try again" },
  { name: "undone", ending: "undone", content: "I built it.", says: "were undone", button: "Try again", keeps: "I built it.", newOnly: true },
  { name: "step limit", ending: "step_limit", content: "Half of it.", says: "step limit", button: "Continue", keeps: "Half of it.", newOnly: true },
  { name: "cut off", ending: "cut_off", content: "I was abo", says: "cut off", button: "Continue", keeps: "I was abo", newOnly: true },
  { name: "no credits to start", ending: "credits", content: refusedRunReply(noCredits), says: noCredits, button: "Get credits", href: "/settings/billing" },
  { name: "credits ran out", ending: "credits", content: `Half of it.\n\n${OUT_OF_CREDITS_REPLY}`, says: OUT_OF_CREDITS_REPLY, button: "Get credits", href: "/settings/billing", keeps: "Half of it." },
  { name: "its own limit reached", ending: "run_limit", content: `Half of it.\n\n${LIMIT_REPLY}`, says: LIMIT_REPLY, button: "Continue", keeps: "Half of it.", newOnly: true },
  { name: "on hold", ending: "account", content: refusedRunReply(PLATFORM_UNAVAILABLE_MESSAGE), says: PLATFORM_UNAVAILABLE_MESSAGE, button: "Open billing", href: "/settings/billing" },
  { name: "own key", ending: "key", content: keyFailureMessage("Your Work key was rejected by the provider."), says: "Your Work key was rejected by the provider. Your request was not sent", button: "Open AI providers", href: "/settings/ai-providers" },
  { name: "the platform's key", ending: "key", content: AI_NOT_CONFIGURED_MESSAGE, says: AI_NOT_CONFIGURED_MESSAGE, button: "Open AI providers", href: "/settings/ai-providers" },
  { name: "model not allowed", ending: "refused", content: refusedRunReply("This model isn't available on your plan. Pick another model or use your own key."), says: "isn't available on your plan", button: "Pick another model" },
  { name: "pictures", ending: "refused", content: RUN_IMAGES_REFUSED_MESSAGE, says: "can't take images anymore", button: "Pick another model" },
  { name: "build failed", ending: "build_failed", content: `I built it.\n\n${BUILD_FAILED_NOTE}`, says: "There are still mistakes in the app", button: "Fix the app", keeps: "I built it." },
  { name: "build failed, in the words stored before", ending: "build_failed", content: `I built it.\n\n${OLD_BUILD_FAILED_NOTES[0]}`, says: "There are still mistakes in the app", button: "Fix the app", keeps: "I built it." },
  { name: "build not checked", ending: "build_unverified", content: `I built it.\n\n${BUILD_UNVERIFIED_NOTE}`, says: "The app was not fully checked", button: "Check the app", keeps: "I built it." },
  { name: "build not checked, in the words stored before", ending: "build_unverified", content: `I built it.\n\n${OLD_BUILD_UNVERIFIED_NOTE}`, says: "The app was not fully checked", button: "Check the app", keeps: "I built it." },
];

const expectCard = ({ says, button, href, keeps }: Row) => {
  expect(card()?.textContent).toContain(says);
  expect(times(says)).toBe(1);
  expect(card()!.querySelectorAll("button, a")).toHaveLength(1);
  expect(action().textContent).toBe(button);
  expect(action().getAttribute("href")).toBe(href ?? null);
  expect(host.textContent).not.toMatch(/(?:App|Build) check:|My apologies|Request cancelled/);
  if (keeps) {
    expect(times(keeps)).toBe(1);
    expect(card()!.textContent).not.toContain(keeps);
  }
  // One way to send it again, not two.
  if (button === "Try again") expect(retryIcon()).toHaveLength(0);
  else expect(retryIcon()).toHaveLength(1);
};

describe("the card under the last reply", () => {
  it.each(rows)("$name", async (row) => {
    await show({ content: row.content, ending: row.ending, status: row.status ?? "completed" });
    expectCard(row);
  });

  it.each(rows.filter(({ newOnly }) => !newOnly))("$name, stored without an ending", async (row) => {
    await show({ content: row.content, status: row.status ?? "completed" });
    expectCard(row);
  });

  it.each(rows)("is not there for an older reply, which keeps its text: $name", async ({ content, ending, status }) => {
    await show({ content, ending, status: status ?? "completed" }, { isLast: false });
    expect(card()).toBeNull();
    if (status) expect(host.textContent).toContain("Request cancelled");
    const note = /(?:App|Build) check:/.exec(content)?.[0];
    if (note) expect(host.textContent).toContain(note);
  });

  it.each(rows)("is not there in a bot's chat: $name", async ({ content, ending, status }) => {
    await show({ content, ending, status: status ?? "completed" }, { botChat: true });
    expect(card()).toBeNull();
  });

  it.each([
    { name: "a run that finished", content: "I built it." },
    { name: "a run going on", content: "", status: "processing" as const },
    { name: "an app that can't be built here", ending: "build_unverified" as const, content: `Done.\n\n${BUILD_NOT_BUILT_NOTE}` },
    { name: "an app that can't be built here, in the words stored before", ending: "build_unverified" as const, content: `Done.\n\n${OLD_BUILD_NOT_BUILT_NOTE}` },
    { name: "a run that went in circles", content: "I got stuck.", ending: "undone" as const, stuck: { reason: "same-error" } as unknown as Doc<"messages">["stuck"] },
  ])("is not there for $name", async ({ name: _, ...message }) => {
    await show(message);
    expect(card()).toBeNull();
  });

  it("keeps the build's note in the text when the card is about credits", async () => {
    await show({ ending: "credits", content: `Half of it.\n\n${OUT_OF_CREDITS_REPLY}\n\n${BUILD_FAILED_NOTE}` });
    expect(card()!.textContent).toBe(`${OUT_OF_CREDITS_REPLY}Get credits`);
    expect(times("The check still finds errors")).toBe(1);
    expect(times(OUT_OF_CREDITS_REPLY)).toBe(1);
  });

  it.each(["credits", "account"] as const)("offers the user's own key while billing is off: %s", async (ending) => {
    await show({ ending, content: refusedRunReply(noCredits) }, { billing: false });
    expect(action().textContent).toBe("Use your own key");
    expect(action().getAttribute("href")).toBe("/settings/ai-providers");
  });
});

describe("its button", () => {
  const failed = { ending: "error", content: LOST_RUN_MESSAGE } as const;

  it("does nothing by itself", async () => {
    for (const { content, ending, status } of rows) await show({ content, ending, status: status ?? "completed" });
    expect(onRetry).not.toHaveBeenCalled();
    expect(onContinue).not.toHaveBeenCalled();
    expect(useChatStore.getState().queuedMessage).toBeNull();
  });

  it.each([
    { name: "stopped", status: "cancelled" as const, content: "" },
    { name: "crashed", ending: "error" as const, content: AGENT_FAILURE_MESSAGE },
    { name: "lost", ending: "error" as const, content: LOST_RUN_MESSAGE },
    { name: "its own limit reached", ending: "run_limit" as const, content: LIMIT_REPLY },
  ])("continues a run that got something done, once: $name", async ({ name: _, ...message }) => {
    await show({ ...message, steps: [wrote] });
    expect(card()!.textContent).toContain("Done so far: changed src/App.tsx.");
    expect(action().textContent).toBe("Continue");
    await click(action());
    await click(action());
    expect(onContinue).toHaveBeenCalledTimes(1);
    expect(onRetry).not.toHaveBeenCalled();
  });

  it("turns Get credits into Continue once credits are back, and sends nothing by itself", async () => {
    const out = { ending: "credits" as const, content: `Half of it.\n\n${OUT_OF_CREDITS_REPLY}`, steps: [wrote] };
    await show(out, { credits: { back: false, resetsAt: Date.UTC(2027, 0, 1) } });
    expect(action().textContent).toBe("Get credits");
    expect(card()!.textContent).toMatch(/They reset (Jan 1|Dec 31), /);
    await show(out, { credits: { back: true } });
    expect(action().textContent).toBe("Continue");
    expect(card()!.textContent).toContain("You can go on now.");
    expect(times("Half of it.")).toBe(1);
    expect(onContinue).not.toHaveBeenCalled();
    await click(action());
    expect(onContinue).toHaveBeenCalledTimes(1);
  });

  it("sends the request again when the run never started for lack of credits", async () => {
    await show({ ending: "credits", content: refusedRunReply(noCredits) }, { credits: { back: true } });
    expect(action().textContent).toBe("Try again");
    expect(retryIcon()).toHaveLength(0);
  });

  it("keeps a held account blocked", async () => {
    await show({ ending: "account", content: refusedRunReply(PLATFORM_UNAVAILABLE_MESSAGE), steps: [wrote] }, { credits: { back: true } });
    expect(action().textContent).toBe("Open billing");
  });

  it("can't continue while something else runs or waits", async () => {
    await show({ ...failed, steps: [wrote] }, { continueDisabled: true });
    await click(action());
    expect(onContinue).not.toHaveBeenCalled();
  });

  it.each<[string, Partial<Doc<"messages">>, RunCredits?]>([
    ["it reached its step limit", { ending: "step_limit", content: "Half of it." }],
    ["it reached its own credit limit", { ending: "run_limit", content: "This run reached its limit." }],
    ["it ran out of credits, which are back", { ending: "credits", content: OUT_OF_CREDITS_REPLY }, { back: true }],
  ])("sends the request again when the agent's memory was cleared after a run and %s", async (_, message, credits) => {
    const ended = { ...message, steps: [wrote] };
    await show(ended, { credits });
    expect(action().textContent).toBe("Continue");
    await show(ended, { credits, forgotten: true });
    expect(action().textContent).toBe("Try again");
    await click(action());
    expect(onContinue).not.toHaveBeenCalled();
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it("tries an undone run again, with nothing said to be done", async () => {
    await show({ ending: "undone", content: "I built it.", steps: [wrote] });
    expect(action().textContent).toBe("Try again");
    expect(card()!.textContent).not.toContain("Done so far");
  });

  it("sends the request again once, also when the new reply is slow to show", async () => {
    await show(failed);
    await click(action());
    await click(action());
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it("can be used again when nothing was sent", async () => {
    onRetry.mockResolvedValue(false);
    await show(failed);
    await click(action());
    await click(action());
    expect(onRetry).toHaveBeenCalledTimes(2);
  });

  it("waits while the chat is sending", async () => {
    await show(failed);
    await act(async () => useChatStore.setState({ sendPending: true }));
    await click(action());
    expect(onRetry).not.toHaveBeenCalled();
  });

  it.each([
    { ending: "build_failed", note: BUILD_FAILED_NOTE, message: "Fix the errors you found in the app." },
    { ending: "build_unverified", note: BUILD_UNVERIFIED_NOTE, message: "Check the app for errors." },
  ] as const)("asks the agent once: $message", async ({ ending, note, message }) => {
    const queued = vi.spyOn(useChatStore.getState(), "queueMessage").mockClear();
    await show({ ending, content: `Done.\n\n${note}` });
    await click(action());
    await click(action());
    const { takeQueuedMessage, finishQueuedMessage } = useChatStore.getState();
    // What the chat panel does with it: its usual send, which checks credits.
    expect(takeQueuedMessage(projectId)).toBe(message);
    await act(async () => finishQueuedMessage("sent"));
    await click(action());
    expect(useChatStore.getState().queuedMessage).toBeNull();
    expect(queued).toHaveBeenCalledTimes(1);
    expect(onRetry).not.toHaveBeenCalled();
  });

  it("can ask again when that message was refused", async () => {
    await show({ ending: "build_failed", content: `Done.\n\n${BUILD_FAILED_NOTE}` });
    await click(action());
    useChatStore.getState().takeQueuedMessage(projectId);
    await act(async () => useChatStore.getState().finishQueuedMessage("blocked"));
    await click(action());
    expect(useChatStore.getState().queuedMessage?.text).toBe("Fix the errors you found in the app.");
  });

  it("opens the model picker", async () => {
    await show({ ending: "refused", content: RUN_IMAGES_REFUSED_MESSAGE });
    await click(action());
    expect(onPickModel).toHaveBeenCalledTimes(1);

    await act(async () => root.render(
      createElement(TooltipProvider, null, createElement(AgentModelSelect, { value: { modelId: "opus" }, onValueChange: vi.fn() })),
    ));
    const picker = host.querySelector<HTMLElement>('[role="combobox"]')!;
    expect(picker.getAttribute("aria-expanded")).toBe("false");
    // As after an earlier use with the mouse, when Radix ignores a click().
    picker.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerType: "mouse", button: 2 }));
    await act(async () => openModelPicker(host));
    expect(picker.getAttribute("aria-expanded")).toBe("true");
  });
});
