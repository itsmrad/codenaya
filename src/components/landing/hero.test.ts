import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { PENDING_PROMPT_KEY } from "@/features/projects/utils/pending-prompt";
import { LandingHero } from "./hero";
import { LandingPromptComposer } from "./landing-prompt-composer";

const page = vi.hoisted(() => ({
  effects: [] as (() => void)[],
  push: vi.fn(),
  mountLand: vi.fn(() => ({ plant: vi.fn(), destroy: vi.fn() })),
  composer: {} as { onSubmit: (prompt: string, mode: string) => Promise<boolean> },
}));
vi.mock("react", async (original) => ({
  ...await original<typeof import("react")>(),
  useEffect: (effect: () => void) => page.effects.push(effect),
  // The scene is in the document by the time an effect runs.
  useRef: (initial: unknown) => ({ current: initial ?? {} }),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: page.push }) }));
vi.mock("./land", () => ({ mountLand: page.mountLand }));
vi.mock("./landing-model-picker", () => ({ LandingModelPicker: () => null }));
vi.mock("@/features/projects/components/prompt-composer", () => ({
  PromptComposer: (props: typeof page.composer) => {
    page.composer = props;
    return null;
  },
}));
const motion = vi.hoisted(() => ({ reduced: false }));
vi.mock("./reveal", () => ({ useHydratedReducedMotion: () => motion.reduced }));

const store = new Map<string, string>();
/** Renders the hero, then runs its effects and the idle work they ask for. */
const visit = async (navigator: object = {}) => {
  vi.stubGlobal("navigator", navigator);
  renderToStaticMarkup(createElement(LandingHero));
  for (const effect of page.effects) effect();
  await vi.dynamicImportSettled();
};

beforeEach(() => {
  vi.useFakeTimers({ now: new Date(2026, 0, 1, 19) });
  vi.stubGlobal("window", { requestIdleCallback: (run: () => void) => run() });
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => store.set(key, value),
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  page.effects.length = 0;
  store.clear();
  motion.reduced = false;
});

it("has its words in the server HTML, visible without a script", () => {
  const html = renderToStaticMarkup(createElement(LandingHero));
  const text = html.replace(/<noscript>.*?<\/noscript>/s, "").replace(/<[^>]+>/g, "");
  expect(text).toContain("Your words, up and running");
  expect(text).toContain("Describe an app. An agent writes the code in a cloud sandbox, and you watch it run.");
  expect(html.replace(/<noscript>.*?<\/noscript>/s, "")).not.toMatch(/opacity:\s*0/);
});

it("offers each theme's drawing lazily, so a hidden one is never fetched", () => {
  const images = renderToStaticMarkup(createElement(LandingHero)).match(/<img[^>]*>/g)!;
  expect(images).toHaveLength(4);
  for (const image of images) expect(image).toContain('loading="lazy"');
});

it("wakes the land at the visitor's hour", async () => {
  await visit();
  expect(page.mountLand).toHaveBeenCalledWith(expect.anything(), { printed: "day", hour: "dusk" });
});

it("mounts no canvas under reduced motion", async () => {
  motion.reduced = true;
  await visit();
  expect(page.mountLand).not.toHaveBeenCalled();
});

it("mounts no canvas for a visitor who saves data", async () => {
  await visit({ connection: { saveData: true } });
  expect(page.mountLand).not.toHaveBeenCalled();
});

it.each([["build", undefined], ["plan", "plan"], ["swarm", "swarm"]])(
  "keeps a %s prompt and its mode, then goes to sign-in before anything else",
  async (mode, savedMode) => {
    const order: string[] = [];
    page.push.mockImplementation((url: string) => {
      order.push(url, JSON.parse(store.get(PENDING_PROMPT_KEY)!).value);
    });
    renderToStaticMarkup(createElement(LandingPromptComposer, { onSubmitted: () => order.push("art") }));
    await page.composer.onSubmit("A recipe app", mode);
    expect(order).toEqual(["/sign-in", "A recipe app", "art"]);
    expect(JSON.parse(store.get(PENDING_PROMPT_KEY)!).mode).toBe(savedMode);
  },
);
