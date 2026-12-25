// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import type { Id } from "../../../../convex/_generated/dataModel";
import { SupervisionPicker } from "./supervision-picker";

const state = vi.hoisted(() => ({ project: undefined as { askBefore?: string; proof?: true } | undefined, set: vi.fn(), prove: vi.fn(), error: vi.fn() }));
vi.mock("@/features/projects/hooks/use-projects", () => ({
  useProject: () => state.project,
  useSetAskBefore: () => state.set,
  useSetProof: () => state.prove,
}));
vi.mock("sonner", () => ({ toast: { error: state.error } }));

let root: Root;
let host: HTMLElement;
const trigger = () => host.querySelector("button")!;
const items = () => [...document.querySelectorAll<HTMLElement>("[role=menuitemradio]")];
const render = async (project?: { askBefore?: string; proof?: true }) => {
  state.project = project;
  await act(async () => root.render(createElement(SupervisionPicker, { projectId: "p1" as Id<"projects"> })));
};
const open = () =>
  act(async () => void trigger().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })));

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  state.set.mockReset().mockResolvedValue(null);
  state.error.mockReset();
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

it("is off until the project has loaded, and unsupervised by default", async () => {
  await render();
  expect(trigger().disabled).toBe(true);
  await render({});
  expect(trigger().disabled).toBe(false);
  expect(trigger().getAttribute("aria-label")).toBe("Unsupervised");
});

it("saves how much the agent asks", async () => {
  await render({});
  await open();
  expect(items().map((item) => item.getAttribute("aria-checked"))).toEqual(["true", "false", "false"]);
  await act(async () => items()[2].click());
  expect(state.set).toHaveBeenCalledWith({ id: "p1", askBefore: "changes" });
});

it("names the saved choice, and unsupervised clears it", async () => {
  await render({ askBefore: "deletes" });
  expect(trigger().getAttribute("aria-label")).toBe("Supervised: ask before deletes");
  await open();
  await act(async () => items()[0].click());
  expect(state.set).toHaveBeenCalledWith({ id: "p1", askBefore: undefined });
});

it("says when the choice could not be saved", async () => {
  state.set.mockRejectedValue(new Error("offline"));
  await render({});
  await open();
  await act(async () => items()[1].click());
  expect(state.error).toHaveBeenCalledOnce();
});

it("turns proving on and off, and says that it uses more credits", async () => {
  state.prove.mockReset().mockResolvedValue(null);
  const box = () => document.querySelector<HTMLElement>("[role=menuitemcheckbox]")!;
  await render({});
  await open();
  expect(box().getAttribute("aria-checked")).toBe("false");
  expect(box().textContent).toContain("Uses more credits");
  await act(async () => box().click());
  expect(state.prove).toHaveBeenCalledWith({ id: "p1", proof: true });
  await render({ proof: true });
  expect(trigger().getAttribute("aria-label")).toBe("Unsupervised, proves its work");
});
