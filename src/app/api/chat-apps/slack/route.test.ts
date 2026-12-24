/// <reference types="vite/client" />
/** A Slack command end to end: the routes and the real send against the real Convex functions. Slack is a mock. */
import { createHmac } from "node:crypto";

import { convexTest, type TestConvex } from "convex-test";
import { getFunctionName, type FunctionReference } from "convex/server";
import { afterEach, beforeEach, describe, expect, it, type MockInstance, vi } from "vitest";

const mocks = vi.hoisted(() => ({ auth: vi.fn(), query: vi.fn(), mutation: vi.fn(), after: vi.fn() }));
vi.mock("@clerk/nextjs/server", () => ({ auth: mocks.auth }));
vi.mock("@/lib/convex-client", () => ({ convex: { query: mocks.query, mutation: mocks.mutation } }));
vi.mock("next/server", async (original) => ({ ...(await original<typeof import("next/server")>()), after: mocks.after }));

import { inngest } from "@/inngest/client";
import { resetRateLimits } from "@/lib/rate-limit";

import { api } from "../../../../../convex/_generated/api";
import type { Id } from "../../../../../convex/_generated/dataModel";
import schema from "../../../../../convex/schema";
import { POST as codeRoute } from "./code/route";
import { POST } from "./route";

const modules = import.meta.glob("../../../../../convex/**/*.ts");
const OWNER = "user_owner";
const SECRET = "slack-signing-secret";
const RESPONSE_URL = "https://hooks.slack.com/commands/T1/1/secret";
const MODEL = "x-ai/grok-4.7";

type AnyRef = FunctionReference<"query" | "mutation">;
let t: TestConvex<typeof schema>;
let projectId: Id<"projects">;
let sent: MockInstance<typeof inngest.send>;
let logged: MockInstance<typeof console.error>;
const fetchMock = vi.fn();
let work: (() => Promise<void>)[];
let triggers = 0;

const call = (kind: "query" | "mutation") => async (ref: AnyRef, args: Record<string, unknown>) => {
  if (getFunctionName(ref) === "platformCatalog:getForServer") {
    const model = {
      id: MODEL, name: MODEL, vendor: "x", provider: "openrouter", providerModelId: MODEL, vision: false,
      tools: "confirmed", access: "everyone", hidden: false, pricing: { mode: "blended", usdPerMTok: 1 },
    };
    return { models: [model], defaultModelId: MODEL, utilityModelId: MODEL };
  }
  return await (t[kind] as (ref: AnyRef, args: unknown) => Promise<unknown>)(ref, args);
};

beforeEach(async () => {
  vi.resetAllMocks();
  resetRateLimits();
  vi.stubEnv("SLACK_SIGNING_SECRET", SECRET);
  vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", "ik");
  vi.stubEnv("OPENROUTER_API_KEY", "sk-or-dummy");
  vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://app.example.com/");
  vi.stubGlobal("fetch", fetchMock);
  fetchMock.mockImplementation(async () => new Response("ok"));
  logged = vi.spyOn(console, "error").mockImplementation(() => {});
  sent = vi.spyOn(inngest, "send").mockResolvedValue({ ids: ["e1"] });
  mocks.auth.mockResolvedValue({ userId: OWNER });
  mocks.query.mockImplementation(call("query"));
  mocks.mutation.mockImplementation(call("mutation"));
  work = [];
  mocks.after.mockImplementation((task: () => Promise<void>) => work.push(task));
  t = convexTest(schema, modules);
  projectId = await t.run((ctx) => ctx.db.insert("projects", { name: "My <App>", ownerId: OWNER, updatedAt: 1 }));
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const bodyOf = (text: string, fields: Record<string, string> = {}) =>
  new URLSearchParams({
    team_id: "T1", team_domain: "acme", user_id: "U1", user_name: "ada", command: "/codenaya", text,
    response_url: RESPONSE_URL, trigger_id: `trigger-${triggers += 1}`, ...fields,
  }).toString();
const signed = (body: string, { secret = SECRET, at = Date.now(), headers = {} as Record<string, string> } = {}) => {
  const timestamp = String(Math.floor(at / 1000));
  return new Request("http://localhost/api/chat-apps/slack", {
    method: "POST",
    body,
    headers: {
      "x-slack-request-timestamp": timestamp,
      "x-slack-signature": `v0=${createHmac("sha256", secret).update(`v0:${timestamp}:${body}`).digest("hex")}`,
      ...headers,
    },
  });
};
/** What Slack shows at once for a command. */
const type = async (text: string, fields?: Record<string, string>) => {
  const response = await POST(signed(bodyOf(text, fields)));
  expect(response.status).toBe(200);
  const answer = (await response.json()) as { response_type: string; text: string };
  expect(answer.response_type).toBe("ephemeral");
  return answer.text;
};
const finishWork = async () => {
  for (const task of work.splice(0)) await task();
};
const newCode = async () => ((await (await codeRoute()).json()) as { code: string }).code;
const connect = async () => {
  await type(`connect ${await newCode()}`);
  await t.withIdentity({ subject: OWNER }).mutation(api.chatApps.update, { projectId });
};
const messages = () => t.run((ctx) => ctx.db.query("messages").collect());
const posted = () => fetchMock.mock.calls.map(([url, init]) => [url, JSON.parse(init.body).text]);

describe("the signature", () => {
  it("answers 404 on both routes without a signing secret", async () => {
    vi.stubEnv("SLACK_SIGNING_SECRET", "");
    expect((await POST(signed(bodyOf("help")))).status).toBe(404);
    expect((await codeRoute()).status).toBe(404);
    expect(mocks.mutation).not.toHaveBeenCalled();
  });

  it.each([
    ["another secret", () => signed(bodyOf("help"), { secret: "guess" })],
    ["an old request", () => signed(bodyOf("help"), { at: Date.now() - 6 * 60_000 })],
    ["a request from the future", () => signed(bodyOf("help"), { at: Date.now() + 6 * 60_000 })],
    ["no signature", () => new Request("http://localhost", { method: "POST", body: bodyOf("help") })],
    ["a signature of another length", () => signed(bodyOf("help"), { headers: { "x-slack-signature": "v0=1" } })],
    ["another time than the signed one", () =>
      signed(bodyOf("help"), { at: Date.now() - 60_000, headers: { "x-slack-request-timestamp": String(Math.floor(Date.now() / 1000)) } })],
  ])("refuses %s", async (_name, request) => {
    expect((await POST(request())).status).toBe(401);
    expect(mocks.mutation).not.toHaveBeenCalled();
  });

  it("refuses a changed or oversized body", async () => {
    const { headers } = signed(bodyOf("help"));
    expect((await POST(new Request("http://localhost", { method: "POST", headers, body: bodyOf("build it") }))).status).toBe(401);
    expect((await POST(signed("a".repeat(70_000)))).status).toBe(413);
  });
});

describe("connecting", () => {
  it("takes the code as typed, once", async () => {
    const code = await newCode();
    expect(code).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    expect(JSON.stringify(await t.run((ctx) => ctx.db.query("chatAppLinks").collect()))).not.toContain(code);
    expect(await type(`connect ${code.toLowerCase()}`)).toContain("Connected.");
    expect(await type(`connect ${code}`)).toContain("wrong or too old");
  });

  it("answers a wrong, an expired and a missing code the same, and stops guessing", async () => {
    const code = await newCode();
    await t.run(async (ctx) => {
      const link = await ctx.db.query("chatAppLinks").first();
      await ctx.db.patch("chatAppLinks", link!._id, { codeExpiresAt: Date.now() - 1 });
    });
    const answers = [await type(`connect ${code}`), await type("connect AAAA-AAAA-AAAA"), await type("connect")];
    expect(new Set(answers).size).toBe(1);
    await type("connect x");
    await type("connect x");
    expect(await type(`connect ${await newCode()}`)).toContain("lot of commands");
  });

  it("gives codes only to signed-in people", async () => {
    mocks.auth.mockResolvedValue({ userId: null });
    expect((await codeRoute()).status).toBe(401);
  });
});

describe("a request", () => {
  it("explains itself without one", async () => {
    expect(await type("")).toBe(await type("help"));
    expect(await type("help")).toContain("/codenaya connect CODE");
  });

  it("says how to connect, and to choose a project", async () => {
    expect(await type("make it blue")).toContain("isn't connected");
    await type(`connect ${await newCode()}`);
    expect(await type("make it blue")).toContain("Choose the project");
    expect(work).toEqual([]);
  });

  it("is answered at once and sent afterwards as the person's own message", async () => {
    await connect();
    const answer = await type("connect the form &amp; show &lt;b&gt;");
    expect(answer).toContain("My &lt;App&gt;");
    expect(answer).toContain("within 30 minutes");
    expect(answer).toContain(`<https://app.example.com/projects/${projectId}|`);
    expect(await messages()).toEqual([]);

    await finishWork();
    expect(await messages()).toMatchObject([
      { role: "user", content: "connect the form & show <b>", projectId },
      { role: "assistant", status: "processing", runModel: { modelId: MODEL } },
    ]);
    expect(sent.mock.calls).toMatchObject([[{ name: "message/sent", data: { ownerId: OWNER, projectId } }]]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("delivered twice starts one run", async () => {
    await connect();
    const body = bodyOf("make it blue");
    await POST(signed(body));
    const again = await POST(signed(body));
    expect(((await again.json()) as { text: string }).text).toContain("already in Codenaya");
    await finishWork();
    expect(sent).toHaveBeenCalledTimes(1);
  });

  it("stops at the daily limit", async () => {
    await connect();
    await t.withIdentity({ subject: OWNER }).mutation(api.chatApps.update, { dailyLimit: 1 });
    await type("make it blue");
    expect(await type("make it red")).toContain("limit of 1 request from Slack");
    expect(work).toHaveLength(1);
  });

  it("waits for a run that is going, and says so", async () => {
    await connect();
    await type("first");
    await finishWork();
    await type("second");
    await finishWork();
    expect(posted()).toEqual([[RESPONSE_URL, expect.stringContaining("Yours starts after it")]]);
    expect(await t.run((ctx) => ctx.db.query("queuedMessages").collect())).toMatchObject([{ content: "second" }]);
  });

  it("with a key in it starts and stores nothing", async () => {
    await connect();
    expect(await type(`use ghp_${"a1B2".repeat(9)}`)).toContain("looks like it has a key");
    expect(work).toEqual([]);
    expect(await t.run((ctx) => ctx.db.query("chatAppRequests").collect())).toEqual([]);
  });

  it("whose send is refused hears why, and gets its request back", async () => {
    await connect();
    vi.stubEnv("OPENROUTER_API_KEY", "");
    await type("make it blue");
    await finishWork();
    expect(posted()).toEqual([[RESPONSE_URL, expect.stringMatching(/^This wasn't started\. .+ <https:\/\/app\.example\.com\/projects\//)]]);
    expect(await messages()).toEqual([]);
    expect(await t.run((ctx) => ctx.db.query("chatAppLinks").first())).toMatchObject({ used: 0 });
  });

  it("whose send breaks says so, without its address in the log", async () => {
    await connect();
    await type("make it blue");
    mocks.query.mockRejectedValue(new Error(`lost ${RESPONSE_URL}`));
    await finishWork();
    expect(posted()).toEqual([[RESPONSE_URL, expect.stringContaining("Something went wrong")]]);
    expect(JSON.stringify(logged.mock.calls)).not.toContain("hooks.slack.com");
  });

  it("is refused when Slack's answer address isn't Slack's", async () => {
    await connect();
    expect(await type("make it blue", { response_url: "https://evil.com/x" })).toContain("incomplete");
    expect(work).toEqual([]);
  });
});
