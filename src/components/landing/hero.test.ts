import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { PENDING_PROMPT_KEY } from "@/features/projects/utils/pending-prompt";
import { LandingHero } from "./hero";
import { lightHour } from "./land-scene";
import { LandingPromptComposer } from "./landing-prompt-composer";

const page = vi.hoisted(() => ({
  push: vi.fn(),
  composer: {} as { onSubmit: (prompt: string, mode: string) => Promise<boolean> },
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: page.push }) }));
vi.mock("./landing-model-picker", () => ({ LandingModelPicker: () => null }));
vi.mock("@/features/projects/components/prompt-composer", () => ({
  PromptComposer: (props: typeof page.composer) => {
    page.composer = props;
    return null;
  },
}));

const store = new Map<string, string>();

beforeEach(() => {
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => store.set(key, value),
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  store.clear();
});

it("has its words in the server HTML, visible without a script", () => {
  const html = renderToStaticMarkup(createElement(LandingHero));
  const text = html.replace(/<noscript>.*?<\/noscript>/, "").replace(/<[^>]+>/g, "");
  expect(text).toContain("Your words, up and running");
  expect(text).toContain("Describe an app. An agent writes the code in a cloud sandbox, and you watch it run.");
  expect(html.replace(/<noscript>.*?<\/noscript>/, "")).not.toMatch(/opacity:\s*0/);
});

it("offers each theme's drawing lazily, so a hidden one is never fetched", () => {
  const images = renderToStaticMarkup(createElement(LandingHero)).match(/<img[^>]*>/g)!;
  expect(images).toHaveLength(4);
  for (const image of images) expect(image).toContain('loading="lazy"');
});

it("draws the visitor's own part of the day", () => {
  expect([5, 9, 10, 16, 17, 19].map((hour) => lightHour(hour))).toEqual(["dawn", "dawn", "day", "day", "dusk", "dusk"]);
});

it.each([["build", undefined], ["plan", "plan"], ["swarm", "swarm"]])(
  "keeps a %s prompt and its mode, then goes to sign-in",
  async (mode, savedMode) => {
    const order: string[] = [];
    page.push.mockImplementation((url: string) => {
      order.push(url, JSON.parse(store.get(PENDING_PROMPT_KEY)!).value);
    });
    renderToStaticMarkup(createElement(LandingPromptComposer, {}));
    await page.composer.onSubmit("A recipe app", mode);
    expect(order).toEqual(["/sign-in", "A recipe app"]);
    expect(JSON.parse(store.get(PENDING_PROMPT_KEY)!).mode).toBe(savedMode);
  },
);
