// @vitest-environment edge-runtime
/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import schema from "./schema";
import { SCAN_LINE_BUDGET } from "./secretScan";

const modules = import.meta.glob("./**/*.ts");

// Built at run time so no key-shaped literal is committed.
const key = (n: number) => `sk_live_${"a1B2c3D4e5F6g7H8".repeat(2)}${n}`;
const uses = (n: number) => `const key = "${key(n)}";`;
const CLEAN = "export {};";
const PAUSED = {
  code: "CONFLICT",
  message: "This project can't be copied right now. Ask the owner to update the share link.",
};

const DIGEST = expect.stringMatching(/^[0-9a-f]{32}$/);

const modes = ["snapshot", "latest"] as const;
type Mode = (typeof modes)[number];

async function setup(content: string) {
  const t = convexTest(schema, modules);
  const owner = t.withIdentity({ subject: "owner" });
  const visitor = t.withIdentity({ subject: "visitor" });
  const { projectId, fileId } = await t.run(async (ctx) => {
    const projectId = await ctx.db.insert("projects", { name: "Site", ownerId: "owner", updatedAt: 1 });
    const fileId = await ctx.db.insert("files", { projectId, name: "pay.ts", type: "file", updatedAt: 1 });
    await ctx.db.insert("fileContents", { fileId, projectId, content });
    return { projectId, fileId };
  });
  return {
    t, owner, visitor, projectId,
    edit: (next: string) => owner.mutation(api.files.updateFile, { id: fileId, content: next }),
    addFile: (name: string, text: string) => owner.mutation(api.files.createFile, { projectId, name, content: text }),
    share: (mode: Mode, extra: { accept?: boolean; updateSnapshot?: boolean; minutes?: 0 | 30 } = {}) => {
      const { accept, updateSnapshot, minutes = 0 } = extra;
      const args = { projectId, options: { mode, minutes, updateSnapshot } };
      return accept ? reviewed((acceptedFindings) => owner.action(api.projects.createShareLink, { ...args, acceptedFindings }))
        : owner.action(api.projects.createShareLink, args);
    },
    enable: (accept?: boolean) =>
      accept ? reviewed((acceptedFindings) => owner.action(api.projects.createShareLink, { projectId, acceptedFindings }))
        : owner.action(api.projects.createShareLink, { projectId }),
    remix: (token: string) => visitor.mutation(api.projects.remixShared, { token }),
    paused: () => owner.query(api.shareCheck.remixPaused, { projectId }),
    project: () => t.run(async (ctx) => (await ctx.db.get("projects", projectId))!),
    checkpoints: () => t.run((ctx) => ctx.db.query("checkpoints").take(10)),
  };
}

const dataOf = async (promise: Promise<unknown>) => {
  const error = await promise.then(() => null, (e: unknown) => e);
  return (error as { data?: Record<string, string> } | null)?.data;
};
/** What the dialog sends back for a refusal: exactly the findings it listed. */
const acceptedFrom = (data?: Record<string, string>) => ({
  ids: (JSON.parse(data!.findings) as { id: string }[]).map(({ id }) => id),
  tooLarge: data!.reason === "scan_too_large",
});
/** Saves, reads the refusal, and saves again accepting it, as the owner does. */
const reviewed = async <T>(save: (accepted?: { ids: string[]; tooLarge: boolean }) => Promise<T>) =>
  save(acceptedFrom(await dataOf(save())));
const copiedText = (t: Awaited<ReturnType<typeof setup>>["t"], id: Id<"projects">) =>
  t.run(async (ctx) =>
    (await ctx.db.query("fileContents").withIndex("by_project", (q) => q.eq("projectId", id)).take(10)).map((row) => row.content),
  );

beforeEach(() => { vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", "share-check-test-key"); });
afterEach(() => { vi.unstubAllEnvs(); });

describe.each(modes)("project check before sharing: %s", (mode) => {
  test("a clean project shares and remixes without a review", async () => {
    const s = await setup(CLEAN);
    const token = await s.share(mode);
    expect(await copiedText(s.t, await s.remix(token))).toEqual([CLEAN]);
    expect(await s.paused()).toBe(false);
    expect(await s.project()).not.toHaveProperty("shareSecretScanAcknowledged");
  });

  test("findings refuse the link, list locations only and change nothing", async () => {
    const s = await setup(`${CLEAN}\n${uses(1)}`);
    const before = await s.project();
    const data = await dataOf(s.share(mode));
    expect(data).toMatchObject({ code: "CONFLICT", reason: "secrets_found" });
    expect(JSON.parse(data!.findings)).toEqual([{ file: "pay.ts", line: 2, rule: "stripe", severity: "high", id: DIGEST }]);
    expect(JSON.stringify(data)).not.toContain(key(1));
    expect(await s.project()).toEqual(before);
    expect(await s.checkpoints()).toEqual([]);
  });

  test("an accepted finding shares and remixes, storing no value", async () => {
    const s = await setup(uses(1));
    const token = await s.share(mode, { accept: true });
    expect(await copiedText(s.t, await s.remix(token))).toEqual([uses(1)]);
    expect(await s.paused()).toBe(false);
    const { shareSecretScanAcknowledged } = await s.project();
    expect(shareSecretScanAcknowledged).toEqual({ at: expect.any(Number), findings: [DIGEST] });
  });

  test("turning a link back on is checked again; turning it off never is", async () => {
    const s = await setup(uses(1));
    const token = await s.share(mode, { accept: true });
    await s.owner.mutation(api.projects.revokeShareLink, { projectId: s.projectId });
    expect(await dataOf(s.enable())).toMatchObject({ reason: "secrets_found" });
    // Saving unchanged options also turns the link on.
    expect(await dataOf(s.share(mode))).toMatchObject({ reason: "secrets_found" });
    expect(await s.t.query(api.projects.getShared, { token })).toBeNull();
    expect(await s.enable(true)).toBe(token);
    expect(await s.t.query(api.projects.getShared, { token })).toEqual({ name: "Site" });
  });

  test("changing only the minutes needs no check", async () => {
    const s = await setup(uses(1));
    const token = await s.share(mode, { accept: true });
    const { shareSecretScanAcknowledged } = await s.project();
    expect(await s.share(mode, { minutes: 30 })).toBe(token);
    expect(await s.project()).toMatchObject({ shareKeepLiveMinutes: 30, shareSecretScanAcknowledged });
  });

  test("a project too large to scan is refused, and shares and remixes once accepted", async () => {
    const s = await setup(CLEAN);
    // Five ~900 KB files: past the scan's 4 MiB read budget.
    await s.t.run(async (ctx) => {
      for (let i = 0; i < 5; i++) {
        const fileId = await ctx.db.insert("files", { projectId: s.projectId, name: `big${i}.js`, type: "file", updatedAt: 0 });
        await ctx.db.insert("fileContents", { fileId, projectId: s.projectId, content: "x".repeat(900 * 1024) });
      }
    });
    expect(await dataOf(s.share(mode))).toMatchObject({ code: "LIMIT_EXCEEDED", reason: "scan_too_large" });
    const token = await s.share(mode, { accept: true });
    expect((await s.project()).shareSecretScanAcknowledged).toEqual({ at: expect.any(Number), findings: null });
    expect(await s.paused()).toBe(false);
    // Snapshots this big are past the existing copy limit, whatever the check says.
    if (mode === "latest") expect(await copiedText(s.t, await s.remix(token))).toHaveLength(6);
    else expect(await dataOf(s.remix(token))).toMatchObject({ code: "LIMIT_EXCEEDED" });
    await s.owner.mutation(api.projects.revokeShareLink, { projectId: s.projectId });
    expect(await s.t.query(api.projects.getShared, { token })).toBeNull();
  });

  test("a project with too many short lines is too large to scan", async () => {
    const s = await setup("}\n".repeat(SCAN_LINE_BUDGET - 1));
    await s.share(mode);
    await s.owner.mutation(api.projects.revokeShareLink, { projectId: s.projectId });
    await s.edit("}\n".repeat(SCAN_LINE_BUDGET));
    expect(await dataOf(s.share(mode, { updateSnapshot: true }))).toMatchObject({ reason: "scan_too_large" });
  });

  test("Continue anyway covers only the findings that were shown", async () => {
    const s = await setup(uses(1));
    const shown = acceptedFrom(await dataOf(s.share(mode)));
    const save = (acceptedFindings: typeof shown) => s.owner.action(api.projects.createShareLink, {
      projectId: s.projectId, options: { mode, minutes: 0 }, acceptedFindings,
    });
    // Saved by the agent or another tab while the dialog was open.
    await s.edit(`${uses(1)}\n${uses(2)}`);
    const again = await dataOf(save(shown));
    expect(again).toMatchObject({ reason: "secrets_found" });
    expect(JSON.parse(again!.findings)).toMatchObject([{ line: 1, id: shown.ids[0] }, { line: 2 }]);
    expect((await s.project()).shareToken).toBeUndefined();
    // Accepting "too large" says nothing about findings, and the other way round.
    expect(await dataOf(save({ ids: [], tooLarge: true }))).toMatchObject({ reason: "secrets_found" });
    await s.edit("}\n".repeat(SCAN_LINE_BUDGET));
    expect(await dataOf(save(shown))).toMatchObject({ reason: "scan_too_large" });
    expect(await save({ ids: [], tooLarge: true })).toHaveLength(32);
  });

  test("a link saved before the check still opens; only copying waits for the owner", async () => {
    const s = await setup(CLEAN);
    const token = await s.share(mode);
    await s.t.run(async (ctx) => {
      for (const table of ["fileContents", "checkpointFiles"] as const) {
        for (const row of await ctx.db.query(table).take(10)) await ctx.db.patch(row._id, { content: uses(1) });
      }
    });
    expect(await s.t.query(api.projects.getShared, { token })).toEqual({ name: "Site" });
    expect(await s.t.query(api.publicPreviews.manifest, { internalKey: "share-check-test-key", token })).not.toBeNull();
    expect(await dataOf(s.remix(token))).toEqual(PAUSED);
    expect(await s.enable(true)).toBe(token);
    await s.remix(token);
  });
});

describe("project check before sharing", () => {
  test.each(modes)("a direct configureShare to %s is refused too", async (mode) => {
    const s = await setup(uses(1));
    const args = { projectId: s.projectId, mode, minutes: 0 as const };
    expect(await dataOf(s.owner.mutation(api.projects.configureShare, args))).toMatchObject({ reason: "secrets_found" });
    expect(await dataOf(s.enable())).toMatchObject({ reason: "secrets_found" });
    await reviewed((acceptedFindings) => s.owner.mutation(api.projects.configureShare, { ...args, acceptedFindings }));
  });

  test("switching mode and updating the snapshot are checked; the shared version stays as it was", async () => {
    const s = await setup(CLEAN);
    const token = await s.share("snapshot");
    await s.edit(uses(1));
    // The snapshot is still the clean one, so enabling and copying it work.
    await s.owner.mutation(api.projects.revokeShareLink, { projectId: s.projectId });
    await s.enable();
    expect(await dataOf(s.share("snapshot", { updateSnapshot: true }))).toMatchObject({ reason: "secrets_found" });
    expect(await dataOf(s.share("latest"))).toMatchObject({ reason: "secrets_found" });
    expect(await copiedText(s.t, await s.remix(token))).toEqual([CLEAN]);
  });

  test("latest: a finding added after an accepted one pauses copying until reviewed or removed", async () => {
    const s = await setup(uses(1));
    const token = await s.share("latest", { accept: true });
    // The accepted line may move.
    await s.edit(`${CLEAN}\n\n  ${uses(1)}`);
    await s.remix(token);

    await s.edit(`${uses(1)}\n${uses(2)}`);
    const refusal = await dataOf(s.remix(token));
    expect(refusal).toEqual(PAUSED);
    expect(await s.t.query(api.projects.getShared, { token })).toEqual({ name: "Site" });
    expect(await s.paused()).toBe(true);

    await s.edit(uses(1));
    expect(await s.paused()).toBe(false);
    await s.remix(token);

    // Replaced in place: same file, line and rule, but a new value.
    await s.edit(uses(3));
    expect(await dataOf(s.remix(token))).toEqual(PAUSED);
    await s.enable(true);
    await s.remix(token);
  });

  test("latest: a replaced private key counts as new", async () => {
    const pem = (body: string) => ["-----BEGIN PRIVATE", " KEY-----\n", body, "\n-----END PRIVATE", " KEY-----"].join("");
    const s = await setup(pem("one"));
    const token = await s.share("latest", { accept: true });
    await s.remix(token);
    await s.edit(pem("two"));
    expect(await dataOf(s.remix(token))).toEqual(PAUSED);
  });

  test("files that are never shared don't count", async () => {
    const s = await setup(CLEAN);
    await s.t.run((ctx) => ctx.db.insert("files", { projectId: s.projectId, name: ".env", type: "file", content: uses(1), updatedAt: 1 }));
    await s.remix(await s.share("latest"));
  });

  test("a secret-named public env var is flagged, since the shared site carries it", async () => {
    const s = await setup(CLEAN);
    await s.t.run((ctx) => ctx.db.insert("projectEnvVars", {
      projectId: s.projectId, ownerId: "owner", key: "VITE_STRIPE_SECRET", visibility: "public",
      plainValue: "plain-value", maskedPreview: "p…", source: "manual", updatedAt: 1,
    }));
    const data = await dataOf(s.share("latest"));
    expect(JSON.parse(data!.findings)).toMatchObject([{ file: "env:VITE_STRIPE_SECRET", rule: "public-env-secret" }]);
    expect(JSON.stringify(data)).not.toContain("plain-value");
    await s.remix(await s.share("latest", { accept: true }));
  });

  test.each(modes)("accepting too large still requires review of public env findings: %s", async (mode) => {
    const s = await setup("}\n".repeat(SCAN_LINE_BUDGET));
    const shown = acceptedFrom(await dataOf(s.share(mode)));
    expect(shown).toEqual({ ids: [], tooLarge: true });
    await s.t.run((ctx) => ctx.db.insert("projectEnvVars", {
      projectId: s.projectId, ownerId: "owner", key: "VITE_STRIPE_SECRET", visibility: "public",
      plainValue: "plain-value", maskedPreview: "p…", source: "manual", updatedAt: 1,
    }));
    const save = (acceptedFindings: typeof shown) => s.owner.action(api.projects.createShareLink, {
      projectId: s.projectId, options: { mode, minutes: 0 }, acceptedFindings,
    });
    const again = await dataOf(save(shown));
    expect(again).toMatchObject({ reason: "scan_too_large" });
    expect(JSON.parse(again!.findings)).toMatchObject([{ file: "env:VITE_STRIPE_SECRET", id: DIGEST }]);
    expect((await s.project()).shareToken).toBeUndefined();
    await save(acceptedFrom(again));
  });

  test("only the owner can read the check or the files to scan", async () => {
    const s = await setup(uses(1));
    await s.share("latest", { accept: true });
    const { projectId } = s;
    for (const caller of [s.t, s.visitor]) {
      await expect(caller.query(api.shareCheck.remixPaused, { projectId })).rejects.toThrow();
      await expect(caller.query(api.shareCheck.filesToScan, { projectId })).rejects.toThrow();
    }
  });

  test("filesToScan returns what a save would share, and nothing when no check is due", async () => {
    const s = await setup(CLEAN);
    const files = (options?: { mode: Mode; minutes: 0; updateSnapshot?: boolean }) =>
      s.owner.query(api.shareCheck.filesToScan, { projectId: s.projectId, options });
    expect(await files({ mode: "snapshot", minutes: 0 })).toEqual([{ path: "pay.ts", content: CLEAN }]);
    await s.share("snapshot");
    await s.edit("changed");
    expect(await files()).toEqual([{ path: "pay.ts", content: CLEAN }]);
    expect(await files({ mode: "snapshot", minutes: 0 })).toBeNull();
    expect(await files({ mode: "snapshot", minutes: 0, updateSnapshot: true })).toEqual([{ path: "pay.ts", content: "changed" }]);
    await s.owner.mutation(api.projects.revokeShareLink, { projectId: s.projectId });
    expect(await files()).toEqual([{ path: "pay.ts", content: CLEAN }]);
    expect(await files({ mode: "latest", minutes: 0 })).toEqual([{ path: "pay.ts", content: "changed" }]);
  });

  test("Review on a paused link lists the findings, and accepting them resumes Remix", async () => {
    const s = await setup(CLEAN);
    const token = await s.share("latest");
    await s.edit(uses(1));
    expect(await s.paused()).toBe(true);
    const data = await dataOf(s.enable());
    expect(JSON.parse(data!.findings)).toMatchObject([{ file: "pay.ts", line: 1, rule: "stripe" }]);
    await s.owner.action(api.projects.createShareLink, { projectId: s.projectId, acceptedFindings: acceptedFrom(data) });
    expect(await s.paused()).toBe(false);
    await s.remix(token);
  });

  test("a Firebase web key and table advice need no review; another Google key does", async () => {
    const web = `const app = { apiKey: "AIza${"Sy1a2B3c4D5e6F7g8H9".repeat(2)}", projectId: "a" };`;
    const s = await setup(web);
    await s.addFile("supabase/migrations/1.sql", "create table todos (id int);");
    const token = await s.share("latest");
    await s.remix(token);
    await s.edit(web.replace("projectId", "version"));
    expect(await s.paused()).toBe(true);
  });

  test("a caller past the copy limit is refused before the shared files are read", async () => {
    const s = await setup(CLEAN);
    const token = await s.share("latest");
    await s.edit(uses(1));
    await s.t.run(async (ctx) => {
      for (let i = 0; i < 20; i++) await ctx.db.insert("projects", { name: `P${i}`, ownerId: "visitor", updatedAt: 1 });
    });
    expect(await dataOf(s.remix(token))).toMatchObject({ code: "LIMIT_EXCEEDED" });
  });

  test("the same line has a different digest in another project", async () => {
    const [a, b] = [await setup(uses(1)), await setup(uses(1))];
    // convex-test numbers ids per instance, so give the second project another id.
    const projectId = await b.t.run(async (ctx) => {
      const id = await ctx.db.insert("projects", { name: "Other", ownerId: "owner", updatedAt: 1 });
      const fileId = await ctx.db.insert("files", { projectId: id, name: "pay.ts", type: "file", updatedAt: 1 });
      await ctx.db.insert("fileContents", { fileId, projectId: id, content: uses(1) });
      return id;
    });
    const first = acceptedFrom(await dataOf(a.share("latest")));
    const other = acceptedFrom(await dataOf(b.owner.action(api.projects.createShareLink, { projectId })));
    expect(other.ids).not.toEqual(first.ids);
  });
});
