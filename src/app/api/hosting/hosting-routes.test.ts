import { ConvexError } from "convex/values";
import { getFunctionName } from "convex/server";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { resetRateLimits } from "@/lib/rate-limit";

const mocks = vi.hoisted(() => ({ userId: "owner" as string | null, query: vi.fn(), mutation: vi.fn(), fetch: vi.fn() }));
vi.mock("@clerk/nextjs/server", () => ({ auth: async () => ({ userId: mocks.userId }) }));
vi.mock("@/lib/convex-client", () => ({ convex: { query: mocks.query, mutation: mocks.mutation } }));
vi.mock("@/features/ai-providers/server/sealed-key", () => ({
  sealProviderKey: async () => ({ ciphertext: "sealed" }),
  openProviderKey: async () => TOKEN,
}));

import { POST as connect } from "./connect/route";
import { POST as publish } from "./publish/route";
import { POST as status } from "./status/route";

const TOKEN = "vcp_secret-token";
const VITE = JSON.stringify({ dependencies: { react: "19" } });
const text = (name: string, content: string, parentId?: string) => ({ _id: name, type: "file", name, content, parentId, storageUrl: null });

let rows: object[];
let env: object[];
let connection: object | null;
let site: Record<string, unknown> | null;
let project: object | null;
/** Vercel's answers by "METHOD /path"; a number answers with that status. */
let host: Record<string, object | number>;

const send = (route: typeof publish, body: object, headers: Record<string, string> = { origin: "http://localhost:3100" }) =>
  route(new Request("http://localhost:3100/api/hosting", { method: "POST", headers, body: JSON.stringify(body) }));
const publishNew = (extra = {}) => send(publish, { projectId: "p1", name: "shop", sendSecrets: false, ...extra });
/** What was asked of Vercel: "METHOD /path" and the JSON sent. */
const asked = () => mocks.fetch.mock.calls.map(([url, init]) => ({
  what: `${init.method} ${new URL(url).pathname}`, url: new URL(url),
  json: typeof init.body === "string" ? JSON.parse(init.body) : undefined, bytes: init.body, init,
}));
const changes = () => mocks.mutation.mock.calls
  .filter(([fn]) => getFunctionName(fn) === "hosting:advance").map(([, args]) => args.change);
const called = (name: string) => mocks.mutation.mock.calls.filter(([fn]) => getFunctionName(fn) === name);

beforeEach(() => {
  vi.resetAllMocks();
  resetRateLimits();
  vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", "key");
  vi.stubEnv("CODENAYA_LOCAL_KEK", Buffer.alloc(32, 1).toString("base64"));
  vi.stubGlobal("fetch", mocks.fetch);
  vi.spyOn(console, "warn").mockImplementation(() => {});
  mocks.userId = "owner";
  project = { _id: "p1" };
  rows = [text("package.json", VITE), text("vite.config.ts", "export default {}"), text("index.html", "<div>")];
  env = [];
  connection = { accountId: "team_1", accountName: "Mine", teamId: "team_1" };
  site = null;
  host = {
    "GET /v2/user": { user: { id: "u1", username: "me", defaultTeamId: "team_2" } },
    "GET /v2/teams": { teams: [{ id: "team_1", name: "Mine", slug: "mine" }] },
    "POST /v11/projects": { id: "prj_1", name: "shop" },
    "GET /v9/projects/prj_1": { id: "prj_1", name: "shop" },
    "POST /v10/projects/prj_1/env": { failed: [] },
    "POST /v2/files": {},
    "POST /v13/deployments": { id: "dpl_1", readyState: "QUEUED", inspectorUrl: "https://vercel.com/mine/shop/1" },
    "GET /v13/deployments/dpl_1": { id: "dpl_1", readyState: "BUILDING" },
    "GET /v9/projects/prj_1/domains": { domains: [{ name: "shop-xyz.vercel.app", verified: true, redirect: null }] },
  };
  mocks.fetch.mockImplementation(async (url: URL | string, init: RequestInit) => {
    const answer = host[`${init.method} ${new URL(url).pathname}`];
    if (answer === undefined) throw new Error(`Unexpected request ${url}`);
    return typeof answer === "number"
      ? Response.json({ error: { code: "x", message: `Bad token ${TOKEN}` } }, { status: answer })
      : Response.json(answer);
  });
  mocks.query.mockImplementation(async (fn) => ({
    "system:getOwnedProject": project,
    "hosting:getForServer": { connection, site },
    "files:getTransferFiles": rows,
    "system:getEnvVarsForSandbox": env,
  })[getFunctionName(fn)]);
  mocks.mutation.mockImplementation(async (fn) =>
    getFunctionName(fn) === "hosting:begin" ? (site?.hostProjectId ? { hostProjectId: site.hostProjectId } : {}) : null);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("who may call", () => {
  test.each([["connect", connect, { token: "t" }], ["publish", publish, { projectId: "p1", name: "shop", sendSecrets: false }], ["status", status, { projectId: "p1" }]] as const)(
    "%s refuses signed-out, cross-site and malformed requests", async (_, route, body) => {
      expect((await send(route, body, { origin: "https://evil.example" })).status).toBe(403);
      expect((await send(route, {})).status).toBe(400);
      mocks.userId = null;
      expect((await send(route, body)).status).toBe(401);
      expect(mocks.fetch).not.toHaveBeenCalled();
      expect(mocks.mutation).not.toHaveBeenCalled();
    });

  test("somebody else's project is not found and nothing leaves", async () => {
    project = null;
    expect((await publishNew()).status).toBe(404);
    expect((await send(status, { projectId: "p1" })).status).toBe(404);
    expect(mocks.fetch).not.toHaveBeenCalled();
  });
});

describe("connect", () => {
  test("tests the token, then saves it sealed", async () => {
    expect(await (await send(connect, { token: TOKEN })).json()).toEqual({ connected: true });
    const [[, saved]] = called("hosting:connect");
    expect(saved).toMatchObject({ userId: "owner", accountId: "team_1", accountName: "Mine", teamId: "team_1", ciphertext: "sealed" });
    expect(JSON.stringify(saved)).not.toContain(TOKEN);
  });

  test("asks which team when there are several, the default one first", async () => {
    host["GET /v2/teams"] = { teams: [{ id: "team_1", name: "One", slug: "one" }, { id: "team_2", name: null, slug: "two" }] };
    expect(await (await send(connect, { token: TOKEN })).json()).toEqual({ teams: [{ id: "team_2", name: "two" }, { id: "team_1", name: "One" }] });
    expect(mocks.mutation).not.toHaveBeenCalled();
    await send(connect, { token: TOKEN, teamId: "team_1" });
    expect(called("hosting:connect")[0][1]).toMatchObject({ accountId: "team_1" });
    expect((await send(connect, { token: TOKEN, teamId: "team_9" })).status).toBe(400);
  });

  test("a rejected token is not saved, and Vercel's text stays here", async () => {
    host["GET /v2/user"] = 403;
    const reply = await (await send(connect, { token: TOKEN })).text();
    expect(JSON.parse(reply).code).toBe("not_allowed");
    expect(reply).not.toContain(TOKEN);
    expect(mocks.mutation).not.toHaveBeenCalled();
  });
});

describe("publish", () => {
  test("makes a project, sends the files and starts the live build", async () => {
    expect(await (await publishNew()).json()).toEqual({ status: "building" });
    const requests = asked();
    expect(requests.map(({ what }) => what)).toEqual([
      "POST /v11/projects", ...Array(4).fill("POST /v2/files"), "POST /v13/deployments",
    ]);
    expect(requests.every(({ url, init }) => url.origin === "https://api.vercel.com" && url.searchParams.get("teamId") === "team_1"
      && init.headers.Authorization === `Bearer ${TOKEN}` && init.redirect === "error")).toBe(true);
    expect(requests[0].json).toEqual({ name: "shop", framework: "vite" });
    const deployment = requests.at(-1)!.json;
    expect(deployment).toMatchObject({ project: "prj_1", target: "production", projectSettings: { framework: "vite" } });
    // A single-page app needs its deep links answered.
    expect(deployment.files.map(({ file }: { file: string }) => file)).toEqual(["package.json", "vite.config.ts", "index.html", "vercel.json"]);
    expect(deployment.files[0]).toMatchObject({ size: VITE.length, sha: expect.stringMatching(/^[0-9a-f]{40}$/) });
    expect(changes()).toEqual([
      { hostProjectId: "prj_1", hostProjectName: "shop" },
      { state: "building", deploymentId: "dpl_1", logUrl: "https://vercel.com/mine/shop/1" },
    ]);
  });

  test("an update goes to the same project, whatever name is sent", async () => {
    site = { accountId: "team_1", hostProjectId: "prj_1", live: { address: "https://shop.vercel.app", at: 1 } };
    rows.push(text("vercel.json", "{}"));
    expect((await publishNew({ name: "other" })).status).toBe(200);
    expect(asked()[0].what).toBe("GET /v9/projects/prj_1");
    // Settings the owner changed in Vercel stay.
    expect(asked().at(-1)!.json).not.toHaveProperty("projectSettings");
    expect(asked().at(-1)!.json.files.filter(({ file }: { file: string }) => file === "vercel.json")).toHaveLength(1);
  });

  test("a name in use is refused before any file leaves, so no other site is written over", async () => {
    host["POST /v11/projects"] = 409;
    expect(await (await publishNew()).json()).toMatchObject({ code: "name_taken" });
    expect(asked()).toHaveLength(1);
    expect(changes()).toEqual([{ state: "failed", errorCode: "name_taken" }]);
  });

  test("a site deleted in Vercel is forgotten", async () => {
    site = { accountId: "team_1", hostProjectId: "prj_1" };
    host["GET /v9/projects/prj_1"] = 404;
    expect(await (await publishNew()).json()).toMatchObject({ code: "site_gone" });
    expect(called("hosting:forget")).toHaveLength(1);
  });

  test("secret variables go only when asked, and are marked secret", async () => {
    env = [
      { key: "VITE_URL", visibility: "public", plainValue: "https://api.example" },
      { key: "VITE_EMPTY", visibility: "public", plainValue: "" },
      { key: "DB_PASSWORD", visibility: "secret" },
    ];
    await publishNew();
    const sent = asked().find(({ what }) => what.endsWith("/env"))!;
    expect(sent.url.searchParams.get("upsert")).toBe("true");
    expect(sent.json).toEqual([{ key: "VITE_URL", value: "https://api.example", type: "encrypted", target: ["production"] }]);
    mocks.fetch.mockClear();
    // This row can't be opened, and a site must not start with half of its secrets.
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await (await publishNew({ sendSecrets: true })).json()).toMatchObject({ code: "secrets_unreadable" });
    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  test("keys in the code need the owner's look first; accepting covers only what was shown", async () => {
    const key = ["sk", "live", "a1B2c3D4e5F6g7H8i9J0k1L2"].join("_");
    rows.push(text("pay.ts", `export const key = "${key}";`));
    const refused = await publishNew();
    const body = await refused.text();
    expect(refused.status).toBe(409);
    expect(body).not.toContain(key);
    const { code, findings } = JSON.parse(body);
    expect(code).toBe("secrets_found");
    expect(mocks.fetch).not.toHaveBeenCalled();
    expect(mocks.mutation).not.toHaveBeenCalled();

    const ids = findings.map(({ id }: { id: string }) => id);
    expect((await publishNew({ acceptedFindings: { ids, tooLarge: false } })).status).toBe(200);
    expect(called("hosting:begin")[0][1].acceptedFindings).toEqual(ids);
    // Accepted once, so the next update doesn't ask again.
    site = { accountId: "team_1", hostProjectId: "prj_1", acceptedFindings: ids };
    expect((await publishNew()).status).toBe(200);
    rows.push(text("other.ts", `export const key = "${key}9";`));
    expect((await publishNew()).status).toBe(409);
  });

  test.each([
    ["not_connected", () => { connection = null; }],
    ["nothing_to_publish", () => { rows = [text("notes.md", "")]; }],
    ["unsupported_app", () => { rows = [text("package.json", "{}")]; }],
    ["needs_nitro", () => { rows = [text("package.json", JSON.stringify({ dependencies: { "@tanstack/react-start": "1" } }))]; }],
    ["too_large", () => {
      const answer = mocks.query.getMockImplementation()!;
      mocks.query.mockImplementation(async (fn) => {
        if (getFunctionName(fn).startsWith("files:getTransferFiles")) throw new ConvexError({ code: "LIMIT_EXCEEDED", message: "x" });
        return answer(fn);
      });
    }],
    ["files_changing", () => {
      const answer = mocks.query.getMockImplementation()!;
      let read = 0;
      mocks.query.mockImplementation(async (fn) => {
        const name = getFunctionName(fn);
        if (name === "files:getTransferFiles") throw new ConvexError({ code: "LIMIT_EXCEEDED", message: "x" });
        if (name === "files:getTransferFilesPart") return { files: [], texts: [{ fileId: "a", content: `${read++}` }], next: null };
        return answer(fn);
      });
    }],
  ])("%s is refused before anything leaves", async (code, arrange) => {
    arrange();
    expect(await (await publishNew()).json()).toMatchObject({ code });
    expect(mocks.fetch).not.toHaveBeenCalled();
    expect(mocks.mutation).not.toHaveBeenCalled();
  });

  test.each(["", "Shop", "-shop", "a.b", "a".repeat(64)])("refuses the name %j", async (name) => {
    expect(await (await publishNew({ name })).json()).toMatchObject({ code: "name_needed" });
    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  test("two at once: the second is told so", async () => {
    mocks.mutation.mockRejectedValue(new ConvexError({ code: "CONFLICT", message: "x" }));
    expect(await (await publishNew()).json()).toMatchObject({ code: "busy" });
    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  test("a picture that can't be read stops the publish instead of leaving a hole", async () => {
    rows.push({ _id: "logo", type: "file", name: "logo.png", storageId: "s1", storageUrl: null });
    expect(await (await publishNew()).json()).toMatchObject({ code: "files_unreadable" });
    expect(asked().some(({ what }) => what === "POST /v13/deployments")).toBe(false);
  });
});

describe("status", () => {
  beforeEach(() => { site = { accountId: "team_1", hostProjectId: "prj_1", state: "building", deploymentId: "dpl_1", attemptId: "a" }; });
  const refresh = () => send(status, { projectId: "p1" });

  test("says nothing while it builds, or while the address still shows the old version", async () => {
    await refresh();
    host["GET /v13/deployments/dpl_1"] = { id: "dpl_1", readyState: "READY", aliasAssigned: false };
    await refresh();
    expect(changes()).toEqual([]);
  });

  test("records the address, the owner's own domain first", async () => {
    host["GET /v13/deployments/dpl_1"] = { id: "dpl_1", readyState: "READY", aliasAssigned: 1 };
    await refresh();
    host["GET /v9/projects/prj_1/domains"] = { domains: [
      { name: "shop.vercel.app", verified: true }, { name: "later.example", verified: false },
      { name: "www.shop.example", verified: true, redirect: "shop.example" }, { name: "shop.example", verified: true },
    ] };
    await refresh();
    expect(changes().map(({ address }) => address)).toEqual(["https://shop-xyz.vercel.app", "https://shop.example"]);
  });

  test("records a failed build, and links only to Vercel's log", async () => {
    host["GET /v13/deployments/dpl_1"] = { id: "dpl_1", readyState: "ERROR", inspectorUrl: "https://evil.example/" };
    await refresh();
    expect(changes()).toEqual([{ state: "failed", errorCode: "build_failed", logUrl: undefined }]);
  });

  test("Vercel being away changes nothing", async () => {
    host["GET /v13/deployments/dpl_1"] = 503;
    expect(await (await refresh()).json()).toMatchObject({ code: "host_unreachable" });
    expect(changes()).toEqual([]);
  });

  test("a finished site asks nothing", async () => {
    site = { ...site, state: "ready" };
    await refresh();
    expect(mocks.fetch).not.toHaveBeenCalled();
  });
});
