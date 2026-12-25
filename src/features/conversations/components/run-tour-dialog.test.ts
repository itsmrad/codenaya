// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import type { Id } from "../../../../convex/_generated/dataModel";

const mocks = vi.hoisted(() => ({ report: undefined as unknown, request: vi.fn() }));
vi.mock("../hooks/use-run-report", () => ({ useRunReport: () => mocks.report, requestRunReport: mocks.request }));

import { RunTourDialog } from "./run-tour-dialog";

const empty = { ownKey: false, startedAt: null, tour: null, modelLabel: null, credits: 0 };
const tour = {
  summary: "The title is blue.",
  groups: [{ title: "Title", what: "It is blue", why: "You asked", files: ["src/index.html"] }],
  tryOut: ["Open the page"],
};
const onClose = vi.fn();
const onOpenFile = vi.fn();
let root: Root;

const render = () =>
  act(async () => root.render(createElement(RunTourDialog, { messageId: "m1" as Id<"messages">, onClose, onOpenFile })));
const button = (label: string) => [...document.querySelectorAll("button")].find((el) => el.textContent?.trim() === label)!;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.clearAllMocks();
  root = createRoot(document.body.appendChild(document.createElement("div")));
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

it("says that it uses credits and asks only on a click", async () => {
  mocks.report = empty;
  mocks.request.mockResolvedValue("You have no credits left.");
  await render();

  expect(document.body.textContent).toContain("This uses credits, once");
  expect(mocks.request).not.toHaveBeenCalled();

  await act(async () => button("Explain changes").click());
  expect(mocks.request).toHaveBeenCalledWith("m1", undefined);
  expect(document.querySelector("[role=status]")?.textContent).toBe("You have no credits left.");
});

it("doesn't name credits for a run on the user's own key", async () => {
  mocks.report = { ...empty, ownKey: true };
  await render();

  expect(document.body.textContent).toContain("It runs on your own key, once");
  expect(document.body.textContent).not.toContain("credits");
});

it("waits for a tour started in another tab, and offers it again when that one was lost", async () => {
  mocks.report = { ...empty, startedAt: Date.now() };
  await render();
  expect(button("Writing the tour…").disabled).toBe(true);

  mocks.report = { ...empty, startedAt: Date.now() - 10 * 60_000 };
  await render();
  expect(button("Explain changes").disabled).toBe(false);
});

it("shows the saved tour and opens its files", async () => {
  mocks.report = { ...empty, tour, modelLabel: "Auto · Small", credits: 1 };
  await render();

  expect(document.body.textContent).toContain("Auto · Small · 1 credit");
  expect(document.body.textContent).toContain("Open the page");
  await act(async () => button("src/index.html").click());
  expect(onOpenFile).toHaveBeenCalledWith("src/index.html");
  expect(onClose).toHaveBeenCalled();
});
