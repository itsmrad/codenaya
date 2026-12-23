import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";
import { AgentModelSelect } from "./agent-model-select";

const locked = vi.hoisted(() => ({ ids: [] as string[] }));
vi.mock("@/features/ai-providers/hooks/use-ai-providers", () => ({
  useAiProviderKeys: () => [],
  usePlatformModelsOrCatalog: () => ({
    defaultModelId: "opus",
    lockedModelIds: locked.ids,
    models: [
      { id: "opus", name: "Claude Opus 5.5", vendor: "Anthropic" },
      { id: "haiku", name: "Claude Haiku 5.5", vendor: "Anthropic" },
      { id: "sol", name: "GPT 6.1 Sol", vendor: "OpenAI" },
    ],
  }),
}));

it.each(["opus", "haiku", "sol"])("keeps a stable, bounded trigger for %s", (modelId) => {
  const html = renderToStaticMarkup(createElement(AgentModelSelect, {
    value: { modelId }, onValueChange: vi.fn(),
  }));
  const trigger = html.match(/<button[^>]*role="combobox"[^>]*>/)?.[0];
  expect(trigger).toContain("w-56");
  expect(trigger).toContain("max-w-full");
  expect(trigger).not.toContain("w-fit");
});

afterEach(() => {
  locked.ids = [];
});

it("asks for a pick when the plan leaves the saved model out, and shows no other as chosen", () => {
  locked.ids = ["fable"];
  const props = { value: { modelId: "fable" }, onValueChange: vi.fn() };
  const html = renderToStaticMarkup(createElement(AgentModelSelect, props));
  expect(html).toContain("Pick a model");
  expect(html).toContain('aria-invalid="true"');

  const select = AgentModelSelect(props).props as { value: string; onValueChange: (value: string) => void };
  expect(select.value).toBe("");
  select.onValueChange("");
  expect(props.onValueChange).not.toHaveBeenCalled();
  select.onValueChange("codenaya:opus");
  expect(props.onValueChange).toHaveBeenCalledWith({ modelId: "opus" });
});

it("keeps a pick on the user's own key, whatever the plan leaves out", () => {
  locked.ids = ["fable"];
  const select = AgentModelSelect({ value: { keyId: "key", modelId: "fable" }, onValueChange: vi.fn() });
  expect((select.props as { value: string }).value).toBe("key:fable");
});
