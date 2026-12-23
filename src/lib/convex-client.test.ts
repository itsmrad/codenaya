import { makeFunctionReference } from "convex/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const write = makeFunctionReference<"mutation">("test:write");

/** A configured client whose first request never gets an answer. */
async function clientWithHeldFirstRequest() {
  vi.stubEnv("NEXT_PUBLIC_CONVEX_URL", "https://example.convex.cloud");
  const fetch = vi
    .fn()
    .mockImplementationOnce(() => new Promise<Response>(() => {}))
    .mockImplementation(async () => new Response(JSON.stringify({ status: "success", value: null })));
  vi.stubGlobal("fetch", fetch);
  const { convex } = await import("./convex-client");
  return { convex, fetch };
}

describe("convex client", () => {
  beforeEach(() => {
    vi.resetModules();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("imports without NEXT_PUBLIC_CONVEX_URL and fails clearly on use", async () => {
    vi.stubEnv("NEXT_PUBLIC_CONVEX_URL", "");
    const { convex } = await import("./convex-client");

    expect(() => convex.query).toThrow(/NEXT_PUBLIC_CONVEX_URL is not set/);
  });

  it("exposes bound client methods when configured", async () => {
    vi.stubEnv("NEXT_PUBLIC_CONVEX_URL", "https://example.convex.cloud");
    const { convex } = await import("./convex-client");

    expect(typeof convex.query).toBe("function");
    expect(typeof convex.mutation).toBe("function");
  });

  it("sends a mutation while an earlier one is still open", async () => {
    const { convex, fetch } = await clientWithHeldFirstRequest();

    void convex.mutation(write, { id: "a" });
    void convex.mutation(write, { id: "b" });

    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
    expect(fetch.mock.calls[1][1].body).toContain('"id":"b"');
  });

  it("keeps the options a caller gives", async () => {
    const { convex, fetch } = await clientWithHeldFirstRequest();

    void convex.mutation(write, {}, { skipQueue: false });
    void convex.mutation(write, {}, { skipQueue: false });
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(fetch).toHaveBeenCalledTimes(1);
  });
});
