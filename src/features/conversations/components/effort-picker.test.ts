// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import type { Id } from "../../../../convex/_generated/dataModel";
import type { AgentModelChoice } from "../agent-models";
import { EffortPicker } from "./effort-picker";

const state = vi.hoisted(() => ({
  project: undefined as { thinkingEffort?: string } | undefined, set: vi.fn(), error: vi.fn(),
  platform: { models: [{ id: "thinks", effort: true }, { id: "plain" }], defaultModelId: "plain" },
}));
vi.mock("@/features/projects/hooks/use-projects", () => ({
  useProject: () => state.project,
  useSetThinkingEffort: () => state.set,
}));
vi.mock("@/features/ai-providers/hooks/use-ai-providers", () => ({
  useAiProviderKeys: () => [{ _id: "k1", provider: "anthropic" }, { _id: "k2", provider: "openai" }],
  usePlatformModelsOrCatalog: () => state.platform,
}));
vi.mock("sonner", () => ({ toast: { error: state.error } }));

let root: Root;
let host: HTMLElement;
const trigger = () => host.querySelector("button");
const items = () => [...document.querySelectorAll<HTMLElement>("[role=menuitemradio]")];
const render = async (project?: { thinkingEffort?: string }, model: AgentModelChoice = { modelId: "thinks" }) => {
  state.project = project;
  await act(async () => root.render(createElement(EffortPicker, { projectId: "p1" as Id<"projects">, model })));
};
const open = () =>
  act(async () => void trigger()!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })));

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

it("is there only for a model whose provider takes the choice", async () => {
  await render({});
  expect(trigger()).not.toBeNull();
  await render({}, { modelId: "plain" });
  expect(trigger()).toBeNull();
  await render({}, { keyId: "k1", modelId: "claude-opus-5-6" });
  expect(trigger()).not.toBeNull();
  await render({}, { keyId: "k2", modelId: "gpt-6.1-sol" });
  expect(trigger()).toBeNull();
});

it("is normal by default, and saves a pick with the project", async () => {
  await render({});
  expect(trigger()!.getAttribute("aria-label")).toBe("Thinking: Normal");
  await open();
  expect(items().map((item) => item.getAttribute("aria-checked"))).toEqual(["false", "true", "false"]);
  await act(async () => items()[2].click());
  expect(state.set).toHaveBeenCalledWith({ id: "p1", effort: "deep" });
});

it("clears the pick with Normal", async () => {
  await render({ thinkingEffort: "quick" });
  expect(trigger()!.getAttribute("aria-label")).toBe("Thinking: Quick");
  await open();
  await act(async () => items()[1].click());
  expect(state.set).toHaveBeenCalledWith({ id: "p1", effort: undefined });
});

it("says when the choice could not be saved", async () => {
  state.set.mockRejectedValue(new Error("offline"));
  await render({});
  await open();
  await act(async () => items()[0].click());
  expect(state.error).toHaveBeenCalledOnce();
});
