// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const harness = vi.hoisted(() => ({ waits: undefined as unknown, close: vi.fn(async () => null), error: vi.fn() }));
vi.mock("convex/react", () => ({ useQuery: () => harness.waits, useMutation: () => harness.close }));
vi.mock("sonner", () => ({ toast: { error: harness.error } }));

import type { Id } from "../../../../convex/_generated/dataModel";
import { ChatWaits } from "./chat-waits";

let host: HTMLElement;
let root: Root;
const draw = () => act(async () => root.render(
  createElement("div", { "data-testid": "chat-panel" },
    createElement(ChatWaits, { conversationId: "c1" as Id<"conversations"> }),
    createElement("textarea", { name: "message" })),
));
const press = (name: string) => act(async () => {
  document.querySelector<HTMLButtonElement>(`button[aria-label="${name}"]`)!.click();
});

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.clearAllMocks();
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

it("says what the chat waits for and until when, and stops it", async () => {
  harness.waits = [{ _id: "w1", waitsFor: "the published site to be ready", until: new Date(2026, 11, 24, 15, 30).getTime(), status: "waiting" }];
  await draw();
  expect(document.querySelector('[role="status"]')!.textContent).toContain(
    "Waiting for the published site to be ready, until 24 Dec, 15:30 at the latest.",
  );
  await press("Stop waiting for the published site to be ready");
  expect(harness.close).toHaveBeenCalledWith({ waitId: "w1" });
  expect(document.activeElement?.tagName).toBe("TEXTAREA");
});

it("shows a report with its link until it is closed", async () => {
  harness.waits = [{ _id: "w1", waitsFor: "x", until: 1, status: "reported", report: "The published site is ready.", url: "https://app.example.com" }];
  await draw();
  expect(document.body.textContent).toContain("The published site is ready.");
  expect(document.querySelector("a")!.getAttribute("href")).toBe("https://app.example.com");
  harness.close.mockRejectedValueOnce(new Error("offline"));
  await press("Close: The published site is ready.");
  expect(harness.error).toHaveBeenCalledWith("Couldn't close this. Try again in a moment.");
});

it("shows nothing while there is nothing", async () => {
  harness.waits = [];
  await draw();
  expect(document.querySelector('[role="status"]')!.textContent).toBe("");
});
