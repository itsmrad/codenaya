import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ query: vi.fn(), mutation: vi.fn() }));
vi.mock("@/lib/convex-client", () => ({ convex: mocks }));

import { buildAgentKitModel } from "./agentkit-model";
import { RELAY_CLAIM_HEADER } from "./relay-claim";

beforeEach(() => {
  vi.resetModules();
  mocks.query.mockReset().mockResolvedValue(true);
  mocks.mutation.mockReset().mockResolvedValue(null);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("chatRelayUrl", () => {
  const urlFor = async (streaming: string | undefined, site: string | undefined) => {
    vi.stubEnv("CHAT_STREAMING", streaming);
    vi.stubEnv("NEXT_PUBLIC_CONVEX_SITE_URL", site);
    // Nothing may be derived from it.
    vi.stubEnv("NEXT_PUBLIC_CONVEX_URL", "https://other-name-1.convex.cloud");
    const { chatRelayUrl } = await import("./model-relay");
    return [chatRelayUrl(), chatRelayUrl()];
  };

  it("is the configured host, region and all", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    for (const [site, url] of [
      ["https://a-b-1.eu-west-1.convex.site", "https://a-b-1.eu-west-1.convex.site/model-relay"],
      ["https://a-b-1.convex.site/ ", "https://a-b-1.convex.site/model-relay"],
      ["http://127.0.0.1:3291", "http://127.0.0.1:3291/model-relay"],
    ]) expect(await urlFor("true", site)).toEqual([url, url]);
    expect(warn).not.toHaveBeenCalled();
  });

  it.each([
    undefined, "", "a-b-1.convex.site", "http://a-b-1.convex.site", "https://a-b-1.convex.cloud", "https://a-b-1.eu-west-1.convex.cloud",
  ])("is null for the site URL %j, and says so once", async (site) => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(await urlFor("true", site)).toEqual([null, null]);
    expect(warn).toHaveBeenCalledOnce();
  });

  it.each([undefined, "", "false", "TRUE", "1"])("is null and quiet while CHAT_STREAMING is %j", async (streaming) => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(await urlFor(streaming, undefined)).toEqual([null, null]);
    expect(warn).not.toHaveBeenCalled();
  });
});

describe("createRelayTurns", () => {
  it.each([
    { attempt: 0, maxAttempts: 4, relayed: true },
    { attempt: 1, maxAttempts: 4, relayed: true },
    { attempt: 1, maxAttempts: 2, relayed: false },
    { attempt: 0, maxAttempts: 1, relayed: false },
    { attempt: 2, maxAttempts: undefined, relayed: false },
  ])("try $attempt of $maxAttempts uses the relay: $relayed", async ({ attempt, maxAttempts, relayed }) => {
    const { ModelRelayMiddleware, createRelayTurns } = await import("./model-relay");
    const relay = createRelayTurns({
      relayUrl: "https://a.convex.site/model-relay", internalKey: "ik", messageId: "m1" as never, provider: "openai", attempt, maxAttempts,
    });
    const model = relay.model(buildAgentKitModel({ provider: "openai", apiKey: "sk-fake", model: "m" }));
    const call = { ...model } as unknown as { url: unknown };
    await relay.run(async () => {
      (model.onCall as unknown as (adapter: unknown, body: unknown) => void)(call, { messages: [] });
      await new ModelRelayMiddleware({ client: {} as never }).transformStepInput({ stepInfo: { stepType: "ai.infer", memoized: false } } as never);
    });
    expect(String(call.url)).toBe(relayed ? "https://a.convex.site/model-relay" : "https://api.openai.com/v1/chat/completions");
    // The run's own model is untouched: build repair makes its calls with it.
    expect(model.url).toBe("https://api.openai.com/v1/chat/completions");
  });

  it("a claim stays with its own call: neither the model nor the next, direct call has it", async () => {
    const { ModelRelayMiddleware, createRelayTurns } = await import("./model-relay");
    const relay = createRelayTurns({
      relayUrl: "https://a.convex.site/model-relay", internalKey: "ik", messageId: "m1" as never, provider: "anthropic", attempt: 0,
    });
    const model = relay.model(buildAgentKitModel({ provider: "anthropic", apiKey: "sk-fake", model: "m" }));
    const infer = () =>
      new ModelRelayMiddleware({ client: {} as never }).transformStepInput({ stepInfo: { stepType: "ai.infer", memoized: false } } as never);
    // As AgentKit does: a shallow copy, so the headers are the model's own object.
    const call = async () => {
      const adapter = { ...model } as unknown as { headers: Record<string, string> };
      (model.onCall as unknown as (adapter: unknown, body: unknown) => void)(adapter, { messages: [] });
      await infer();
      return Object.keys(adapter.headers);
    };
    await relay.run(async () => {
      expect(await call()).toEqual(expect.arrayContaining(["anthropic-version", RELAY_CLAIM_HEADER]));
      mocks.query.mockResolvedValue(false);
      expect(await call()).not.toContain(RELAY_CLAIM_HEADER);
      // An inference that isn't this model's finds no call to route.
      await infer();
    });
    expect(Object.keys((model as unknown as { headers: object }).headers)).not.toContain(RELAY_CLAIM_HEADER);
    expect(mocks.query).toHaveBeenCalledTimes(2);
  });
});
