import { describe, expect, it, vi } from "vitest";

import { atLiveSandboxCap, killProjectPreviews } from "../project-sandbox";
import { createProviderCooldown, createWithFailover } from "./failover";
import { listAll } from "./fanout";
import { findProvider } from "./ids";
import { getProvider } from "./registry";
import { type ProviderId, type Sandbox, SandboxConfigError, type SandboxProvider, SandboxRateLimitError } from "./types";

const metadata = { userId: "u1", projectId: "p1" };

/** An E2B account holding its own sandboxes, whose native ids another account may also use. */
const fakeAccount = (account: string | undefined, ...nativeIds: string[]) => {
  const live = new Set(nativeIds);
  const handle = (id: string) => ({ provider: "e2b", ...(account && { account }), id }) as Sandbox;
  const provider = {
    id: "e2b", account, maxSessionMs: 3_600_000,
    create: vi.fn(async () => handle("new")),
    connect: vi.fn(async (id: string) => handle(id)),
    list: vi.fn(async () => [...live].map((id) => ({ id, metadata, endAt: new Date(0) }))),
    kill: vi.fn(async (id: string) => live.delete(id)),
  } satisfies SandboxProvider;
  return { provider, live };
};

const setup = () => {
  const ours = fakeAccount(undefined, "same");
  const theirs = fakeAccount("conn1", "same");
  const cooldown = createProviderCooldown();
  return { ours, theirs, providers: [ours.provider, theirs.provider], health: { primary: "e2b" as ProviderId, fallbacks: [] as ProviderId[], cooldown } };
};

describe("two accounts of one provider, holding the same native id", () => {
  it("gets each sandbox from its own account, and none from an account not given", async () => {
    const { ours, theirs, providers } = setup();

    expect(await findProvider(providers, { provider: "e2b" })?.connect("same")).toEqual({ provider: "e2b", id: "same" });
    expect(theirs.provider.connect).not.toHaveBeenCalled();
    expect(await findProvider(providers, { provider: "e2b", account: "conn1" })?.connect("same")).toMatchObject({ account: "conn1" });
    expect(ours.provider.connect).toHaveBeenCalledTimes(1);

    expect(findProvider(providers, { provider: "e2b", account: "conn2" })).toBeUndefined();
    expect(findProvider([ours.provider], { provider: "e2b", account: "conn1" })).toBeUndefined();
    expect(findProvider([theirs.provider], { provider: "e2b" })).toBeUndefined();
  });

  it("lists both, each tagged with its account", async () => {
    const { providers, health } = setup();

    const listed = await listAll(providers, { metadata }, { ...health, skip: "failing" });

    expect(listed.map(({ provider, account, id }) => [provider, account, id])).toEqual([["e2b", undefined, "same"], ["e2b", "conn1", "same"]]);
  });

  it.each([undefined, "conn1"])("kills only on the account that listed the sandbox (%s)", async (account) => {
    const { ours, theirs, providers, health } = setup();
    (account ? ours : theirs).provider.list.mockResolvedValue([]);

    expect(await killProjectPreviews(providers, "u1", "p1", health)).toEqual([account ? "e2b~conn1:same" : "e2b:same"]);

    expect([...ours.live]).toEqual(account ? ["same"] : []);
    expect([...theirs.live]).toEqual(account ? [] : ["same"]);
  });

  it("a connected account's failed list or kill cools that account down, never ours", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    for (const method of ["list", "kill"] as const) {
      const { ours, theirs, providers, health } = setup();
      theirs.provider[method].mockRejectedValue(new Error("their quota"));

      expect(await killProjectPreviews(providers, "u1", "p1", health)).toEqual(["e2b:same"]);

      expect([...ours.live]).toEqual([]);
      expect(health.cooldown.isCoolingDown("e2b~conn1")).toBe(true);
      expect(health.cooldown.isCoolingDown("e2b~conn2")).toBe(false);
      expect(health.cooldown.isCoolingDown("e2b")).toBe(false);
    }
  });

  it("a connected account's failed list never fails the cap, though its provider is one of our fallbacks", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { ours, theirs, health } = setup();
    const blaxel = { ...fakeAccount(undefined).provider, id: "blaxel" as const };
    const cap = { ...health, primary: "blaxel" as const, fallbacks: ["e2b" as const] };
    theirs.provider.list.mockRejectedValue(new Error("their quota"));

    expect(await atLiveSandboxCap([blaxel, ours.provider, theirs.provider], "u1", cap)).toBe(false);

    ours.provider.list.mockRejectedValue(new Error("ours down"));
    await expect(atLiveSandboxCap([blaxel, ours.provider], "u1", cap)).rejects.toThrow("ours down");
  });

  it("our own cooldown leaves connected accounts alone", () => {
    const cooldown = createProviderCooldown();
    cooldown.failed("e2b", new SandboxRateLimitError("ours"));

    expect(cooldown.isCoolingDown("e2b")).toBe(true);
    expect(cooldown.isCoolingDown("e2b~conn1")).toBe(false);
  });
});

describe("connected accounts stay closed", () => {
  it("never enter failover, first or as the fallback", async () => {
    const { ours, theirs, health } = setup();

    for (const providers of [[ours.provider, theirs.provider], [theirs.provider, ours.provider], [theirs.provider]]) {
      await expect(createWithFailover({ timeoutMs: 1, metadata }, { providers, cooldown: health.cooldown })).rejects.toThrow("cannot take part in failover");
    }
    expect(ours.provider.create).not.toHaveBeenCalled();
    expect(theirs.provider.create).not.toHaveBeenCalled();
  });

  it.each(["conn1", ""])("getProvider refuses account %j instead of opening ours", (account) => {
    vi.stubEnv("E2B_API_KEY", "key");
    try {
      expect(getProvider("e2b").id).toBe("e2b");
      expect(() => getProvider("e2b", account)).toThrow(SandboxConfigError);
      expect(() => getProvider("e2b", account)).toThrow("connected account");
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
