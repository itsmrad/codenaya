// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { PROMPT_EXAMPLES } from "../utils/prompt-examples";
import { PromptComposer } from "./prompt-composer";

const mocks = vi.hoisted(() => ({ reduceMotion: false, renders: 0 }));
vi.mock("motion/react", async (original) => ({ ...(await original<object>()), useReducedMotion: () => mocks.reduceMotion }));
vi.mock("@/features/conversations/hooks/use-agent-tasks", () => ({ useSwarmEnabled: () => false }));
vi.mock("@/features/conversations/hooks/use-enhance-prompt", () => ({ useEnhancePrompt: () => ({ isEnhancing: false }) }));
vi.mock("@/features/conversations/components/plan-mode-toggle", () => ({
  PlanModeToggle: () => {
    mocks.renders += 1;
    return null;
  },
}));

const LETTER_MS = 60;
const PAUSE_LETTERS = 25;

let root: Root;
const box = () => document.querySelector("textarea")!;
const wait = (letters: number) => act(async () => vi.advanceTimersByTime(letters * LETTER_MS));
const render = () => act(async () =>
  root.render(createElement(PromptComposer, { onSubmit: async () => true, signedIn: false, showModelSelect: false })));

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("IntersectionObserver", class { observe() {} disconnect() {} });
  vi.useFakeTimers();
  mocks.reduceMotion = false;
  root = createRoot(document.body.appendChild(document.createElement("div")));
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("types the next example into the box without rendering the composer", async () => {
  await render();
  expect(box().placeholder).toBe(PROMPT_EXAMPLES[0]);
  mocks.renders = 0;
  await wait(PAUSE_LETTERS + 1);
  expect(box().placeholder).toBe("");
  await wait(5);
  expect(box().placeholder).toBe(PROMPT_EXAMPLES[1].slice(0, 5));
  expect(mocks.renders).toBe(0);
});

it("stands still in a hidden tab, and goes on where it was", async () => {
  await render();
  await wait(PAUSE_LETTERS + 1 + 5);
  const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(true);
  await wait(100);
  expect(box().placeholder).toBe(PROMPT_EXAMPLES[1].slice(0, 5));
  hidden.mockReturnValue(false);
  await wait(1);
  expect(box().placeholder).toBe(PROMPT_EXAMPLES[1].slice(0, 6));
});

it("keeps what is typed out while the box is focused", async () => {
  await render();
  await wait(PAUSE_LETTERS + 1 + 5);
  await act(async () => box().focus());
  await wait(100);
  expect(box().placeholder).toBe(PROMPT_EXAMPLES[1].slice(0, 5));
});

it("shows the first example only, with reduced motion", async () => {
  mocks.reduceMotion = true;
  await render();
  await wait(100);
  expect(box().placeholder).toBe(PROMPT_EXAMPLES[0]);
});
