import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";

import type { Id } from "../../../../convex/_generated/dataModel";
import { envCatalog } from "../platform";
import { DefaultModelSelect } from "./default-model-select";

const harness = vi.hoisted(() => ({ freeLimited: true }));

vi.mock("../hooks/use-ai-providers", async (original) => {
  const actual = await original<typeof import("../hooks/use-ai-providers")>();
  return {
    ...actual,
    useSetAiPreferences: () => vi.fn(),
    usePlatformModelsOrCatalog: () =>
      actual.platformModels({ ...envCatalog("openrouter"), defaultModelId: "openai/gpt-6-luna" }, harness.freeLimited),
  };
});

const ASKS = "Pick a model your plan includes";
const render = (defaultModelId: string, defaultKeyId: string | null = null) =>
  renderToStaticMarkup(
    createElement(DefaultModelSelect, { keys: [], defaultKeyId: defaultKeyId as Id<"aiProviderKeys"> | null, defaultModelId }),
  );

it("asks for another default when the plan leaves the saved one out", () => {
  harness.freeLimited = true;
  expect(render("anthropic/claude-opus-5.5")).toContain(ASKS);
});

it.each([
  ["the plan's model", "openai/gpt-6-luna", null],
  ["a default nobody saved", "openai/gpt-5.6-luna", null],
  ["the user's own key", "anthropic/claude-opus-5.5", "key"],
])("doesn't ask for %s", (_, modelId, keyId) => {
  harness.freeLimited = true;
  expect(render(modelId, keyId)).not.toContain(ASKS);
});

it("doesn't ask when nothing is restricted", () => {
  harness.freeLimited = false;
  expect(render("anthropic/claude-opus-5.5")).not.toContain(ASKS);
});
