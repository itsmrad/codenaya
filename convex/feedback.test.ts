// @vitest-environment edge-runtime
/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import schema from "./schema";
import { MAX_CHAT_IMAGE_BYTES } from "../src/features/conversations/chat-images";
import { MAX_REPORT_MESSAGE_LENGTH } from "../src/features/feedback/report";

const modules = import.meta.glob("./**/*.ts");

const INTERNAL_KEY = "test-internal-key";
const ALICE = "user_alice";
const BOB = "user_bob";

beforeEach(() => {
  vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", INTERNAL_KEY);
  vi.stubEnv("ADMIN_EMAIL", "admin@example.com");
});

afterEach(() => {
  vi.unstubAllEnvs();
});

function setup() {
  const t = convexTest(schema, modules);
  // convex-test leaves contentType unset; the real upload sets it.
  const upload = (contentType: string, bytes = 16) =>
    t.run(async (ctx) => {
      const storageId = await ctx.storage.store(new Blob([new Uint8Array(bytes)]));
      await ctx.db.patch(storageId as unknown as Id<"chatImages">, { contentType } as never);
      return storageId;
    });
  const send = (
    userId: string,
    extra: { message?: string; pictureId?: string; requestId?: string; internalKey?: string } = {},
  ) =>
    t.mutation(api.feedback.create, {
      internalKey: INTERNAL_KEY,
      userId,
      message: "The preview stays blank",
      details: { page: "/projects/abc" },
      ...extra,
    });
  const reports = () => t.run((ctx) => ctx.db.query("feedbackReports").collect());
  const stored = (id: Id<"_storage">) => t.run(async (ctx) => (await ctx.db.system.get("_storage", id)) !== null);
  return { t, upload, send, reports, stored };
}

const page = { paginationOpts: { numItems: 10, cursor: null } };

describe("feedback.create", () => {
  test("stores the report with its picture", async () => {
    const { send, reports, upload } = setup();
    const pictureId = await upload("image/png");

    expect(await send(ALICE, { pictureId })).toBeNull();
    expect(await reports()).toMatchObject([{ userId: ALICE, pictureId, details: { page: "/projects/abc" } }]);
  });

  test("a retry after a lost reply succeeds without a second report", async () => {
    const { send, reports, upload, stored } = setup();
    const pictureId = await upload("image/png");

    await send(ALICE, { pictureId });
    expect(await send(ALICE, { pictureId })).toBeNull();
    await expect(send(ALICE, { pictureId, message: "Another problem" })).rejects.toThrow("Upload not found");
    expect(await reports()).toHaveLength(1);
    expect(await stored(pictureId)).toBe(true);
  });

  test("a text-only retry with the same request id does not save a second report", async () => {
    const { send, reports } = setup();
    const requestId = "11111111-1111-4111-8111-111111111111";

    await send(ALICE, { requestId });
    expect(await send(ALICE, { requestId })).toBeNull();
    expect(await reports()).toHaveLength(1);
    await send(ALICE, { requestId: "22222222-2222-4222-8222-222222222222" });
    expect(await reports()).toHaveLength(2);
  });

  test("a pictured retry with a new upload keeps one report and drops the spare", async () => {
    const { send, reports, upload, stored } = setup();
    const requestId = "11111111-1111-4111-8111-111111111111";
    const pictureId = await upload("image/png");
    const spare = await upload("image/png");

    await send(ALICE, { requestId, pictureId });
    expect(await send(ALICE, { requestId, pictureId: spare })).toBeNull();
    expect(await reports()).toMatchObject([{ userId: ALICE, pictureId, requestId }]);
    expect(await stored(pictureId)).toBe(true);
    expect(await stored(spare)).toBe(false);
  });

  test("deletes an upload that is not an allowed picture", async () => {
    const { send, reports, upload, stored } = setup();
    for (const pictureId of [await upload("image/svg+xml"), await upload("image/png", MAX_CHAT_IMAGE_BYTES + 1)]) {
      expect(await send(ALICE, { pictureId })).toContain("Pictures must be");
      expect(await stored(pictureId)).toBe(false);
    }
    expect(await reports()).toEqual([]);
  });

  test("refuses bad text, a wrong key and a picture another report holds", async () => {
    const { send, reports, upload, stored } = setup();
    const pictureId = await upload("image/png");
    await send(ALICE, { pictureId });

    await expect(send(BOB, { pictureId })).rejects.toThrow("Upload not found");
    await expect(send(BOB, { pictureId: "nonsense" })).rejects.toThrow("Upload not found");
    await expect(send(BOB, { message: "  " })).rejects.toThrow("empty or too long");
    await expect(send(BOB, { message: "x".repeat(MAX_REPORT_MESSAGE_LENGTH + 1) })).rejects.toThrow("too long");
    await expect(send(BOB, { internalKey: "nope" })).rejects.toThrow("Invalid internal key");
    expect(await reports()).toHaveLength(1);
    expect(await stored(pictureId)).toBe(true);
  });

  test("refuses a deleted account", async () => {
    const { t, send } = setup();
    await t.mutation(internal.users.markDeleted, { clerkUserId: ALICE });

    await expect(send(ALICE)).rejects.toThrow("deleted");
    await expect(t.withIdentity({ subject: ALICE }).mutation(api.feedback.generateUploadUrl)).rejects.toThrow("deleted");
  });
});

describe("feedback.list", () => {
  test("only the admin reads reports", async () => {
    const { t, send, upload } = setup();
    await send(ALICE, { pictureId: await upload("image/png") });

    await expect(t.query(api.feedback.list, page)).rejects.toThrow("Not found");
    await expect(t.withIdentity({ subject: ALICE }).query(api.feedback.list, page)).rejects.toThrow("Not found");

    const admin = t.withIdentity({ subject: "user_admin", email: "admin@example.com", emailVerified: true });
    const result = await admin.query(api.feedback.list, page);
    expect(result.page).toMatchObject([{ userId: ALICE, message: "The preview stays blank" }]);
    expect(result.page[0].pictureUrl).toEqual(expect.any(String));
  });
});

describe("account deletion", () => {
  test("removes the user's reports and pictures, and no one else's", async () => {
    vi.useFakeTimers();
    const { t, send, reports, upload, stored } = setup();
    const alicePicture = await upload("image/png");
    const bobPicture = await upload("image/png");
    await send(ALICE, { pictureId: alicePicture });
    await send(ALICE);
    await send(BOB, { pictureId: bobPicture });

    await t.mutation(internal.users.markDeleted, { clerkUserId: ALICE });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    vi.useRealTimers();

    expect(await reports()).toMatchObject([{ userId: BOB }]);
    expect(await stored(alicePicture)).toBe(false);
    expect(await stored(bobPicture)).toBe(true);
  });
});
