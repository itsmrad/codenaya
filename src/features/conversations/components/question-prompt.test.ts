// @vitest-environment happy-dom
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { getFunctionName, type FunctionReference } from "convex/server";
import { ConvexError } from "convex/values";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { ApprovalPrompt } from "@/features/integrations/components/approval-prompt";

import type { Id } from "../../../../convex/_generated/dataModel";
import { DEFAULT_AGENT_MODEL_ID } from "../agent-models";
import { ChatNotices } from "./chat-notices";
import { QuestionPrompt } from "./question-prompt";

const NOW = 1_000_000;
const PROJECT = "p1" as Id<"projects">;
const data = vi.hoisted(() => ({ questions: [] as unknown, approvals: [] as unknown[], answer: vi.fn(), toast: vi.fn() }));
vi.mock("sonner", () => ({ toast: { error: data.toast, success: vi.fn() } }));
vi.mock("@/features/billing/components/free-limits-note", () => ({ FreeLimitsNote: () => null }));
vi.mock("convex/react", () => ({
  useQueries: () => ({ waiting: data.questions }),
  useQuery: () => data.approvals,
  useMutation: (reference: FunctionReference<"mutation">) =>
    getFunctionName(reference) === "runQuestions:answer" ? data.answer : vi.fn(),
}));

const question = (fields: object = {}) => ({
  _id: "q1", projectId: PROJECT, projectName: "Shop", conversationId: "c1", messageId: "m1",
  question: "Which database?", detail: "The app saves orders.",
  options: [{ id: "sql", label: "Postgres" }, { id: "kv", label: "A key-value store" }],
  allowText: true, expiresAt: NOW + 90_000, ...fields,
});

let root: Root;
let host: HTMLElement;
const render = (node: ReactNode = createElement(QuestionPrompt, { projectId: PROJECT })) => act(async () => root.render(node));
const button = (name: string) => [...host.querySelectorAll("button")].find((item) => item.textContent === name)!;
const click = (name: string) => act(async () => button(name).click());

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers({ now: NOW });
  data.questions = [question()];
  data.approvals = [];
  data.answer.mockReset().mockResolvedValue("recorded");
  data.toast.mockReset();
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("QuestionPrompt", () => {
  test("asks, with the time left, and sends the chosen option", async () => {
    await render();
    const card = host.querySelector("[role=region]")!;
    expect(card.getAttribute("aria-label")).toBe("The agent asks: Which database?");
    // "Needs you" leaves out a card that has this.
    expect(card.getAttribute("data-approval-prompt")).toBe("q1");
    expect(card.textContent).toContain("The app saves orders.");
    expect(card.textContent).toContain("1:30 left");
    expect(card.className).not.toContain("warning");

    await click("A key-value store");
    expect(data.answer).toHaveBeenCalledWith({ id: "q1", optionId: "kv" });
  });

  test("sends the user's own words, and nothing for an empty box", async () => {
    await render();
    const input = host.querySelector("input")!;
    expect(host.querySelector(`label[for="${input.id}"]`)?.textContent).toBe("Your answer");
    expect(button("Send answer").disabled).toBe(true);
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "SQLite");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await click("Send answer");
    expect(data.answer).toHaveBeenCalledWith({ id: "q1", text: "SQLite" });
  });

  test("shows no box when only the options count", async () => {
    data.questions = [question({ allowText: undefined })];
    await render();
    expect(host.querySelector("input")).toBeNull();
  });

  test("takes the answers away when the time is up", async () => {
    await render();
    await act(async () => vi.advanceTimersByTime(90_000));
    expect(host.querySelector("button")).toBeNull();
    expect(host.querySelector("[role=status]")?.textContent).toBe("The agent stopped waiting for an answer.");
  });

  test("an answer that came too late closes the card", async () => {
    data.answer.mockResolvedValue("expired");
    await render();
    await click("Postgres");
    expect(host.querySelector("button")).toBeNull();
    expect(data.toast).toHaveBeenCalledWith("Your answer came too late. The agent had stopped waiting.");
  });

  test("an answer that was refused says why and can be sent again", async () => {
    data.answer.mockRejectedValue(new ConvexError({ code: "INVALID_ARGUMENT", message: "Credentials cannot be sent in chat." }));
    await render();
    await click("Postgres");
    expect(data.toast).toHaveBeenCalledWith("Credentials cannot be sent in chat.");
    expect(button("Postgres").disabled).toBe(false);
  });

  test.each([
    ["another project's question", [question({ projectId: "p2" })]],
    ["a question while loading", undefined],
    ["anything when the backend can't list them", new Error("Could not find public function")],
  ])("doesn't show %s", async (_, questions) => {
    data.questions = questions;
    await render();
    expect(host.innerHTML).toBe("");
  });
});

test("the chat loads the card with this project's first question", async () => {
  const notices = createElement(ChatNotices, {
    projectId: PROJECT, conversationId: null, model: { modelId: DEFAULT_AGENT_MODEL_ID, keyId: "k1" },
    mode: "build", continuingSwarm: false,
  });
  data.questions = [question({ projectId: "p2" })];
  await render(notices);
  expect(host.querySelector("[role=region]")).toBeNull();

  data.questions = [question()];
  await render(createElement("div", null, notices));
  await vi.waitFor(() => expect(host.querySelector("[role=region]")?.textContent).toContain("Which database?"));
});

test("an approval keeps its card", async () => {
  data.approvals = [{
    _id: "a1", projectId: PROJECT, providerId: "github", toolName: "create_issue", argsPreview: '{"title":"Hi"}',
    status: "pending", createdAt: NOW, expiresAt: NOW + 60_000,
  }];
  await render(createElement(ApprovalPrompt, { projectId: PROJECT }));
  const card = host.querySelector("[data-approval-prompt=a1]")!;
  expect(card.getAttribute("aria-label")).toBe("Approval required for GitHub tool create_issue");
  expect(card.textContent).toContain("GitHub wants to run create_issue");
  expect(card.textContent).toContain("It cannot be undone");
  expect(card.className).toContain("bg-warning-surface");
  expect(card.querySelector("pre")?.textContent).toBe('{"title":"Hi"}');
  expect([...card.querySelectorAll("button")].map((item) => item.textContent)).toEqual(["Deny", "Approve this run"]);

  await act(async () => vi.advanceTimersByTime(60_000));
  expect(card.querySelector("button")).toBeNull();
  expect(card.querySelector("[role=status]")?.textContent).toContain("Nothing ran.");
});
