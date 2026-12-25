import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { takePendingImport } from "@/features/projects/utils/pending-import";
import { PENDING_PROMPT_KEY, savePendingPrompt } from "@/features/projects/utils/pending-prompt";
import { START_DRAFT_KEY } from "@/features/conversations/store/clear-chat-drafts";
import { LandingHero } from "./hero";
import { lightHour } from "./land-scene";
import { LandingPromptComposer } from "./landing-prompt-composer";

const page = vi.hoisted(() => ({
  push: vi.fn(),
  composer: {} as {
    onSubmit: (prompt: string, mode: string) => Promise<boolean>;
    pictures: { fileState: [unknown[], (update: () => unknown[]) => void]; button: ReactElement<{ onImport: () => void }> };
  },
  keep: vi.fn(async (_key: string, _files: File[]) => true),
  toast: vi.fn(),
}));
vi.mock("sonner", () => ({ toast: { error: page.toast } }));
vi.mock("@/features/conversations/store/draft-images", () => ({ keepDraftImages: page.keep }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: page.push }) }));
vi.mock("./landing-model-picker", () => ({ LandingModelPicker: () => null }));
vi.mock("@/features/projects/components/prompt-composer", () => ({
  PromptComposer: (props: typeof page.composer) => {
    page.composer = props;
    return null;
  },
}));

const useState = vi.hoisted(() => vi.fn());
vi.mock("react", async (original) => {
  const react = await original<typeof import("react")>();
  useState.mockImplementation(react.useState);
  return { ...react, useState };
});

const store = new Map<string, string>();

beforeEach(() => {
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => store.set(key, value),
    removeItem: (key: string) => store.delete(key),
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  page.push.mockReset();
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

it("says before sign-in when the browser can't keep a picture, and stays", async () => {
  const file = new File(["x"], "sketch.png", { type: "image/png" });
  const box = () => renderToStaticMarkup(createElement(LandingPromptComposer, {}));
  // The composer's first state is a link's prompt, the second its pictures.
  useState.mockImplementationOnce(() => [undefined, vi.fn()]);
  useState.mockImplementationOnce(() => [[{ id: "a", type: "file", url: "blob:a", mediaType: "image/png", file }], vi.fn()]);
  box();
  page.keep.mockResolvedValueOnce(false);
  expect(await page.composer.onSubmit("Like this", "build")).toBe(false);
  expect(page.toast).toHaveBeenCalledWith(expect.stringContaining("can't keep your picture"));
  expect(page.push).not.toHaveBeenCalled();
  expect(store.has(PENDING_PROMPT_KEY)).toBe(false);

  expect(await page.composer.onSubmit("Like this", "build")).toBe(true);
  expect(page.keep).toHaveBeenLastCalledWith(START_DRAFT_KEY, [file]);
  expect(page.push).toHaveBeenCalledWith("/sign-in");
});

it("keeps the wish to import, and drops an earlier prompt, then goes to sign-in", () => {
  savePendingPrompt("From before");
  renderToStaticMarkup(createElement(LandingPromptComposer, {}));
  page.composer.pictures.button.props.onImport();
  expect(page.push).toHaveBeenCalledWith("/sign-in");
  expect(store.has(PENDING_PROMPT_KEY)).toBe(false);
  // Empty: the dashboard opens the import without an address.
  expect(takePendingImport()).toBe("");
});
