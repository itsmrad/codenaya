import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { LandingModelPicker } from "./landing-model-picker";

const query = vi.hoisted(() => ({ loading: false, stored: null as { modelId: string } | null }));
vi.mock("convex/react", () => ({
  useQuery: () => query.loading ? undefined : ({ defaultModelId: "opus", models: [{ id: "opus", name: "Claude Opus 5.5", vendor: "Anthropic", access: "everyone" }, { id: "gpt", name: "GPT", vendor: "OpenAI", access: "everyone" }] }),
}));
vi.mock("@/features/conversations/hooks/use-agent-model", () => ({
  useStoredAgentModel: () => query.stored, setModel: vi.fn(),
}));

it("fills the remaining toolbar width without adding a divider before Clear", () => {
  const html = renderToStaticMarkup(createElement(LandingModelPicker));
  expect(html).toContain('class="relative flex min-w-0 flex-1"');
  expect(html).toMatch(/<button[^>]*class="[^"]*w-full/);
  expect(html).not.toContain("border-r");
});

it("holds its place in the row while the catalog loads", () => {
  query.loading = true;
  expect(renderToStaticMarkup(createElement(LandingModelPicker))).toBe('<div class="flex-1"></div>');
});

it("marks a picked model Free can't run as Pro, only while billing is on", () => {
  query.loading = false;
  const chip = (restrictFree: boolean) => renderToStaticMarkup(createElement(LandingModelPicker, { restrictFree }));
  query.stored = { modelId: "gpt" };
  expect(chip(true)).toContain('aria-label="Model: GPT, Pro"');
  expect(chip(true)).toContain(">Pro</span>");
  expect(chip(false)).not.toContain("Pro");
  query.stored = null; // the default, which Free runs
  expect(chip(true)).not.toContain("Pro");
});
