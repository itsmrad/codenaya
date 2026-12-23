// @vitest-environment edge-runtime
/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { api } from "./_generated/api";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");
const INTERNAL_KEY = "test-internal-key";

const rows = (t: ReturnType<typeof convexTest>) =>
  t.run((ctx) => ctx.db.query("proWaitlist").collect());

describe("waitlist.join (#250)", () => {
  beforeEach(() => {
    vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", INTERNAL_KEY);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  test("stores an email once, whatever its case", async () => {
    const t = convexTest(schema, modules);
    await t.mutation(api.waitlist.join, { internalKey: INTERNAL_KEY, email: "Ada@Example.com" });
    await t.mutation(api.waitlist.join, { internalKey: INTERNAL_KEY, email: " ada@example.com " });

    expect(await rows(t)).toEqual([expect.objectContaining({ email: "ada@example.com" })]);
  });

  const addUser = (t: ReturnType<typeof convexTest>, email: string, emailVerified?: boolean) =>
    t.run((ctx) => ctx.db.insert("users", { clerkUserId: "user_1", email, emailVerified, updatedAt: 0 }));
  const join = { internalKey: INTERNAL_KEY, email: "ada@example.com" };

  test("stores the account whose verified address it is, on a new row or a signed-out one", async () => {
    const fresh = convexTest(schema, modules);
    await addUser(fresh, "Ada@Example.com", true);
    await fresh.mutation(api.waitlist.join, { ...join, userId: "user_1" });
    expect(await rows(fresh)).toEqual([expect.objectContaining({ userId: "user_1" })]);

    const later = convexTest(schema, modules);
    await addUser(later, "Ada@Example.com", true);
    await later.mutation(api.waitlist.join, join);
    expect((await rows(later))[0].userId).toBeUndefined();
    await later.mutation(api.waitlist.join, { ...join, userId: "user_1" });
    expect(await rows(later)).toEqual([expect.objectContaining({ userId: "user_1" })]);
  });

  test.each([
    ["another address", "other@example.com", true],
    ["an unverified address", "ada@example.com", false],
    ["an address of unknown status", "ada@example.com", undefined],
    ["no profile yet", undefined, undefined],
  ])("stores no account for a caller with %s", async (_, email, emailVerified) => {
    const t = convexTest(schema, modules);
    if (email) await addUser(t, email, emailVerified);

    // Once as a new row, once as an existing one.
    for (let i = 0; i < 2; i++) {
      await t.mutation(api.waitlist.join, { ...join, userId: "user_1" });
      const [row, ...rest] = await rows(t);
      expect(rest).toEqual([]);
      expect(row.email).toBe("ada@example.com");
      expect(row.userId).toBeUndefined();
    }
  });

  test("refuses a call without the internal key", async () => {
    const t = convexTest(schema, modules);
    await expect(
      t.mutation(api.waitlist.join, { internalKey: "wrong", email: "ada@example.com" }),
    ).rejects.toThrow();
    expect(await rows(t)).toEqual([]);
  });
});
