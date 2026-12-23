import { beforeEach, describe, expect, it, vi } from "vitest";

import type { AiProviderKeySummary } from "../../../../convex/aiProviders";
import { envCatalog } from "@/features/ai-providers/platform";
import { platformModels } from "@/features/ai-providers/hooks/use-ai-providers";
import { DEFAULT_AGENT_MODEL_ID } from "../agent-models";
import { setModel, useAgentModel as runAgentModel } from "./use-agent-model";

const LOCKED = "anthropic/claude-opus-5.5";
// An admin default other than the id `getPreferences` answers when nothing is saved.
const FREE_MODEL = "openai/gpt-6-luna";
const catalog = { ...envCatalog("openrouter"), defaultModelId: FREE_MODEL };

const harness = vi.hoisted(() => ({
  keys: [] as unknown[],
  preferences: undefined as { defaultKeyId: string | null; defaultModelId: string } | undefined,
  platform: undefined as unknown,
}));

// The hook runs outside React here: read the store directly and skip effects.
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useSyncExternalStore: (_: unknown, read: () => unknown) => read(),
  useEffect: () => {},
}));
vi.mock("@/features/ai-providers/hooks/use-ai-providers", async (original) => ({
  ...(await original<typeof import("@/features/ai-providers/hooks/use-ai-providers")>()),
  useAiProviderKeys: () => harness.keys,
  useAiPreferences: () => harness.preferences,
  usePlatformModels: () => harness.platform,
}));

const key = { _id: "key", provider: "openrouter", label: "Mine", status: "active" } as unknown as AiProviderKeySummary;
const picked = () => runAgentModel()[0];

beforeEach(() => {
  // The pick outlives a test in the module: start each with none.
  setModel(null as never);
  harness.keys = [key];
  harness.preferences = { defaultKeyId: null, defaultModelId: DEFAULT_AGENT_MODEL_ID };
  harness.platform = platformModels(catalog, true);
});

describe("useAgentModel on Free", () => {
  it("gives a user who picked nothing the plan's model", () => {
    expect(picked()).toEqual({ modelId: FREE_MODEL });
  });

  it("keeps a saved default the plan leaves out, so the picker asks", () => {
    harness.preferences = { defaultKeyId: null, defaultModelId: LOCKED };
    expect(picked()).toEqual({ modelId: LOCKED });
  });

  it("never moves a forbidden pick to the user's key or another model", () => {
    harness.preferences = { defaultKeyId: "key", defaultModelId: LOCKED };
    setModel({ modelId: LOCKED });
    expect(picked()).toEqual({ modelId: LOCKED });
  });

  it("keeps a pick on the user's own key", () => {
    setModel({ keyId: "key", modelId: LOCKED });
    expect(picked()).toEqual({ keyId: "key", modelId: LOCKED });
  });

  it("still falls back from a model that left the catalog", () => {
    setModel({ modelId: "gone/model" });
    expect(picked()).toEqual({ modelId: FREE_MODEL });
  });
});

it("keeps every pick when nothing is restricted", () => {
  harness.platform = platformModels(catalog);
  setModel({ modelId: LOCKED });
  expect(picked()).toEqual({ modelId: LOCKED });
});
