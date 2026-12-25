// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import type { Id } from "../../../../convex/_generated/dataModel";

const mocks = vi.hoisted(() => ({ report: undefined as unknown, request: vi.fn(), setState: vi.fn() }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("../hooks/use-run-report", () => ({
  useRunReport: () => mocks.report,
  useSetProblemState: () => mocks.setState,
  requestRunReport: mocks.request,
}));

import { useChatStore } from "../store/use-chat-store";
import { RunReviewDialog } from "./run-review-dialog";

const empty = { ownKey: false, startedAt: null, tour: null, problems: null, runs: 1, modelLabel: null, credits: 0 };
const problem = { title: "Crashes when empty", detail: "It reads the first row.", file: "a.ts", line: 3 };
let root: Root;

const render = () =>
  act(async () =>
    root.render(createElement(RunReviewDialog, {
      messageId: "m1" as Id<"messages">, projectId: "p1" as Id<"projects">, onClose: vi.fn(), onOpenFile: vi.fn(),
    })));
const button = (label: string) =>
  [...document.querySelectorAll("button")].find((el) => (el.getAttribute("aria-label") ?? el.textContent)?.trim() === label)!;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.clearAllMocks();
  mocks.setState.mockResolvedValue(null);
  useChatStore.setState({ queuedMessage: null, sendPending: false });
  root = createRoot(document.body.appendChild(document.createElement("div")));
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

it("says what it reads and that it uses credits, and asks only on a click", async () => {
  mocks.report = { ...empty, runs: 3 };
  mocks.request.mockResolvedValue(null);
  await render();

  expect(document.body.textContent).toContain("the last 3 runs");
  expect(document.body.textContent).toContain("This uses credits");
  expect(mocks.request).not.toHaveBeenCalled();
  await act(async () => button("Get a second opinion").click());
  expect(mocks.request).toHaveBeenCalledWith("m1", "review");
});

it("sends a problem to the chat, and marks it once it was sent", async () => {
  mocks.report = { ...empty, problems: [problem] };
  await render();
  await act(async () => button("Fix this: Crashes when empty").click());

  const { queuedMessage, takeQueuedMessage, finishQueuedMessage } = useChatStore.getState();
  expect(queuedMessage).toMatchObject({ projectId: "p1" });
  expect(queuedMessage?.text).toContain("Crashes when empty\nFile: a.ts (Line 3)\nIt reads the first row.");
  expect(mocks.setState).not.toHaveBeenCalled();

  await act(async () => {
    takeQueuedMessage("p1");
    finishQueuedMessage("sent");
  });
  expect(mocks.setState).toHaveBeenCalledWith({ messageId: "m1", index: 0, state: "sent" });
});

it("puts a problem aside and brings it back", async () => {
  mocks.report = { ...empty, problems: [problem] };
  await render();
  await act(async () => button("Not important: Crashes when empty").click());
  expect(mocks.setState).toHaveBeenCalledWith({ messageId: "m1", index: 0, state: "not_important" });

  mocks.report = { ...empty, problems: [{ ...problem, state: "not_important" }] };
  await render();
  expect(document.body.textContent).not.toContain("It reads the first row.");
  await act(async () => button("Bring back: Crashes when empty").click());
  expect(mocks.setState).toHaveBeenLastCalledWith({ messageId: "m1", index: 0 });
});

it("says when nothing was found", async () => {
  mocks.report = { ...empty, problems: [], modelLabel: "Other" };
  await render();

  expect(document.body.textContent).toContain("No real problems found.");
  expect(button("Get a second opinion")).toBeUndefined();
});
