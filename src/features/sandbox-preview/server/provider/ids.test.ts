import { describe, expect, it } from "vitest";

import {
  canonicalSandboxIdOrNull, clientSandboxId, parsePublicSandboxIdOrNull, parseSnapshotRefOrNull, toPublicSandboxId, toSnapshotRef,
} from "./ids";
import { PROVIDER_IDS } from "./types";

describe("public sandbox ids", () => {
  it.each(PROVIDER_IDS)("round-trips a prefixed %s id", (provider) => {
    expect(parsePublicSandboxIdOrNull(toPublicSandboxId({ provider, id: "i3ab9xk2" }))).toEqual({ provider, nativeId: "i3ab9xk2" });
  });

  it("round-trips a Blaxel sandbox name, which the client always gets prefixed", () => {
    const name = "cn-a1b2c3d4e5f6g7h8i9j0";
    expect(parsePublicSandboxIdOrNull(`blaxel:${name}`)).toEqual({ provider: "blaxel", nativeId: name });
    expect(canonicalSandboxIdOrNull(`blaxel:${name}`)).toBe(`blaxel:${name}`);
    expect(clientSandboxId({ provider: "blaxel", id: name }, false)).toBe(`blaxel:${name}`);
    expect(clientSandboxId({ provider: "blaxel", id: name }, true)).toBe(`blaxel:${name}`);
  });

  it("reads an unprefixed id as E2B's, so open previews keep working", () => {
    expect(parsePublicSandboxIdOrNull("i3ab9xk2")).toEqual({ provider: "e2b", nativeId: "i3ab9xk2" });
  });

  it.each([
    "",
    "other:abc", // unknown provider
    "E2B:abc", // providers are matched exactly
    "Blaxel:cn-abc",
    "e2b:",
    ":abc",
    "e2b:a:b",
    "e2b:../etc",
    "e2b:abc def",
    `e2b:${"a".repeat(129)}`,
    "e2b~:abc", // an empty connection
    "e2b~conn1:",
    "e2b~conn1", // an account, no sandbox
    "e2b~a~b:abc",
    "e2b~a b:abc",
    "e2b~../x:abc",
    "~conn1:abc",
    "other~conn1:abc",
    "e2b:conn1~abc",
    `e2b~${"a".repeat(129)}:abc`,
  ])("rejects %j", (id) => {
    expect(parsePublicSandboxIdOrNull(id)).toBeNull();
  });

  it.each(PROVIDER_IDS)("names a connected %s account in the id, whatever the client gets", (provider) => {
    const sandbox = { provider, account: "conn1", id: "abc" };

    expect(toPublicSandboxId(sandbox)).toBe(`${provider}~conn1:abc`);
    expect(clientSandboxId(sandbox, false)).toBe(`${provider}~conn1:abc`);
    expect(clientSandboxId(sandbox, true)).toBe(`${provider}~conn1:abc`);
    expect(parsePublicSandboxIdOrNull(`${provider}~conn1:abc`)).toEqual({ provider, account: "conn1", nativeId: "abc" });
    expect(canonicalSandboxIdOrNull(`${provider}~conn1:abc`)).toBe(`${provider}~conn1:abc`);
  });

  it("gives the client E2B's id unprefixed until another provider can host a sandbox", () => {
    expect(clientSandboxId({ provider: "e2b", id: "abc" }, false)).toBe("abc");
    expect(clientSandboxId({ provider: "e2b", id: "abc" }, true)).toBe("e2b:abc");
  });

  it("keys a sandbox the same with or without its prefix, and nothing for a malformed id", () => {
    expect(canonicalSandboxIdOrNull("abc")).toBe("e2b:abc");
    expect(canonicalSandboxIdOrNull("e2b:abc")).toBe("e2b:abc");
    expect(canonicalSandboxIdOrNull("other:abc")).toBeNull();
  });
});

describe("stored snapshot ids", () => {
  it.each([
    ["snap", { provider: "e2b", id: "snap" }],
    ["abc123:default", { provider: "e2b", id: "abc123:default" }],
    ["team/my-snapshot:v1.2", { provider: "e2b", id: "team/my-snapshot:v1.2" }],
    ["blaxel:snap", { provider: "blaxel", id: "snap" }],
    ["e2b~conn1:abc123:default", { provider: "e2b", account: "conn1", id: "abc123:default" }],
    ["blaxel~conn1:snap", { provider: "blaxel", account: "conn1", id: "snap" }],
  ] as const)("round-trips %s", (ref, snapshot) => {
    expect(parseSnapshotRefOrNull(ref)).toEqual(snapshot);
    expect(toSnapshotRef(snapshot)).toBe(ref);
  });

  it.each(["", "blaxel:", "e2b~:snap", "e2b~conn1:", "e2b~conn1", "e2b~a~b:snap", "other~conn1:snap", "a b"])("rejects %j", (ref) => {
    expect(parseSnapshotRefOrNull(ref)).toBeNull();
  });
});
