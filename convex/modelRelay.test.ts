// @vitest-environment edge-runtime
/// <reference types="vite/client" />
import { AsyncLocalStorage } from "node:async_hooks";
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { PLATFORM_PROVIDER_IDS } from "../src/features/ai-providers/platform";
import { buildAgentKitModel } from "../src/features/ai-providers/server/agentkit-model";
import {
  MAX_REQUEST_BYTES,
  MODEL_RELAY_PATH,
  RELAY_CLAIM_HEADER,
  RELAY_CLAIM_TTL_MS,
  RELAY_FAILED,
  RELAY_REFUSED_STATUS,
  type PlanClaim,
  type TurnClaim,
  relayFormat,
  sealForRelay,
  signRelayClaim,
} from "../src/features/ai-providers/server/relay-claim";
import { LIMIT_CODE } from "../src/features/ai-providers/server/chatgpt/failures";
import { MAX_HELD_BYTES } from "../src/features/ai-providers/server/stream-assembler";
import { STALLED_RUN_MS, lastRunActivity } from "../src/features/conversations/agent-steps";
import { api, internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import {
  HEADERS_WAIT_MS,
  HEARTBEAT_MS,
  MAX_OPEN_RELAYS,
  OPEN_TRIES,
  OPEN_WAIT_MS,
  RENEW_MS,
  SLOT_TTL_MS,
} from "./modelRelay";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");
const INTERNAL_KEY = "test-internal-key";
const PROVIDER_KEY = "sk-fake-provider-key";
const REQUEST = { model: "fake/model", messages: [{ role: "user", content: "Private prompt" }] };

/** One provider call: the test answers it and sends its stream piece by piece. */
interface ProviderCall {
  url: string;
  init: RequestInit;
  body: Record<string, unknown>;
  answer: (response: Response) => void;
  fail: (error: Error) => void;
  stream: (status?: number) => void;
  send: (...events: (object | string)[]) => Promise<void>;
  comment: (text: string) => Promise<void>;
  end: () => Promise<void>;
}

const flush = () => vi.advanceTimersByTimeAsync(0);
let calls: ProviderCall[];

const provide = (url: string, init: RequestInit) => {
  let controller!: ReadableStreamDefaultController<Uint8Array>;
  const events = new ReadableStream<Uint8Array>({ start: (c) => void (controller = c) });
  return new Promise<Response>((resolve, reject) => {
    init.signal!.addEventListener("abort", () => {
      const error = new DOMException("Aborted", "AbortError");
      reject(error);
      try {
        controller.error(error);
      } catch { /* Ended before. */ }
    });
    calls.push({
      url, init, body: JSON.parse(init.body as string),
      answer: resolve,
      fail: reject,
      stream: () => resolve(new Response(events, { status: 200 })),
      send: async (...sent) => {
        for (const event of sent) {
          controller.enqueue(new TextEncoder().encode(`data: ${typeof event === "string" ? event : JSON.stringify(event)}\n\n`));
        }
        await flush();
      },
      comment: async (text) => {
        controller.enqueue(new TextEncoder().encode(`: ${text}\n\n`));
        await flush();
      },
      end: async () => {
        controller.close();
        await flush();
      },
    });
  });
};

const setup = async (status: Doc<"messages">["status"] = "processing") => {
  const t = convexTest(schema, modules);
  const { projectId, messageId } = await t.run(async (ctx) => {
    const projectId = await ctx.db.insert("projects", { name: "App", ownerId: "user_alice", updatedAt: 1 });
    const conversationId = await ctx.db.insert("conversations", { projectId, title: "Chat", updatedAt: 1 });
    const messageId = await ctx.db.insert("messages", { conversationId, projectId, role: "assistant", content: "", status });
    return { projectId, messageId };
  });
  const claim: TurnClaim = { messageId, turn: 0, attempt: 0, provider: "openrouter", format: "openai-chat" };
  const post = async ({ claim: fields = {}, token, headers = {}, body = JSON.stringify(REQUEST), method = "POST" }: {
    claim?: Partial<TurnClaim>; token?: string; headers?: Record<string, string>; body?: string; method?: string;
  } = {}) =>
    t.fetch(MODEL_RELAY_PATH, {
      method,
      headers: {
        [RELAY_CLAIM_HEADER]: token ?? await signRelayClaim({ ...claim, ...fields }, INTERNAL_KEY),
        authorization: `Bearer ${PROVIDER_KEY}`,
        ...headers,
      },
      ...(method === "POST" ? { body } : {}),
    });
  return {
    t, messageId, post,
    /** Posts, and lets the relay get to its provider call. The response comes once that answers. */
    start: async (options?: Parameters<typeof post>[0]) => {
      const response = post(options);
      await vi.waitFor(() => expect(calls.length).toBeGreaterThan(0));
      return { response, call: calls.at(-1)! };
    },
    live: () => t.withIdentity({ subject: "user_alice" }).query(api.liveText.get, { projectId, messageId }),
    slots: () => t.run((ctx) => ctx.db.query("relaySlots").collect()),
    message: () => t.run((ctx) => ctx.db.get("messages", messageId)),
    stop: () => t.mutation(api.system.updateMessageStatus, { internalKey: INTERNAL_KEY, messageId, status: "cancelled" }),
  };
};

const HEAD = { id: "gen-1", created: 1, model: "fake/model" };
const chunk = (delta: object, finish_reason: string | null = null) => ({ ...HEAD, object: "chat.completion.chunk", choices: [{ index: 0, delta, finish_reason }] });
const USAGE = { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 };
const FINISH = [chunk({}, "stop"), { ...HEAD, choices: [], usage: USAGE }, "[DONE]"];
const replyOf = (content: string, usage: object = { usage: USAGE }) => ({
  ...HEAD, object: "chat.completion", choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content } }], ...usage,
});

let logged: ReturnType<typeof vi.spyOn>[];
let aborted: { mock: { contexts: unknown[] } };

beforeEach(() => {
  calls = [];
  vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", INTERNAL_KEY);
  vi.stubGlobal("fetch", vi.fn(provide));
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
  // convex-test finds its database by async context, which a real timer keeps and a fake one loses.
  for (const name of ["setTimeout", "setInterval"] as const) {
    const set = globalThis[name] as (fn: () => void, ms?: number) => unknown;
    vi.stubGlobal(name, (fn: () => void, ms?: number) => set(AsyncLocalStorage.bind(fn), ms));
  }
  aborted = vi.spyOn(AbortController.prototype, "abort");
  logged = (["log", "info", "warn", "error"] as const).map((level) => vi.spyOn(console, level).mockImplementation(() => {}));
});
afterEach(() => {
  // Convex's runtime ends the action when a request is aborted a second time.
  expect(new Set(aborted.mock.contexts).size).toBe(aborted.mock.contexts.length);
  // Whatever a test did, neither the key nor a word of the request reaches the logs.
  const logs = JSON.stringify(logged.flatMap((spy) => spy.mock.calls));
  expect(logs).not.toContain(PROVIDER_KEY);
  expect(logs).not.toContain("Private prompt");
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe("a slot that could not be taken because other replies start at the same moment", () => {
  /** Two rows for one reply make `open` throw, as a write conflict does once Convex stops retrying it. */
  const block = (s: Awaited<ReturnType<typeof setup>>) => s.t.run(async (ctx) => {
    const { projectId } = (await ctx.db.get("messages", s.messageId))!;
    const row = { messageId: s.messageId, projectId, turn: 0, attempt: 0, start: 0, text: "", updatedAt: 0 };
    await ctx.db.insert("runText", row);
    return await ctx.db.insert("runText", row);
  });

  test("is asked for again, and the call is made once", async () => {
    const s = await setup();
    const extra = await block(s);
    // Each wait asks for one random number.
    const waited = vi.spyOn(Math, "random").mockReturnValue(0.5);
    const response = s.post();
    await vi.waitFor(() => expect(waited).toHaveBeenCalledTimes(2));
    expect(calls).toEqual([]);
    await s.t.run((ctx) => ctx.db.delete("runText", extra));
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    expect(await s.slots()).toHaveLength(1);
    calls[0].answer(new Response("busy", { status: 503 }));
    expect((await response).status).toBe(503);
    expect(await s.slots()).toEqual([]);
  });

  test("fails after a few tries, without a provider call", async () => {
    const s = await setup();
    await block(s);
    const waited = vi.spyOn(Math, "random").mockReturnValue(0.5);
    const failed = expect(s.post()).rejects.toThrow();
    await vi.waitFor(() => expect(waited).toHaveBeenCalledTimes(OPEN_TRIES - 1), { timeout: 20_000 });
    await vi.advanceTimersByTimeAsync(OPEN_WAIT_MS * 2 ** OPEN_TRIES);
    await failed;
    expect(calls).toEqual([]);
    expect(await s.slots()).toEqual([]);
  });
});

describe("what the relay refuses, before any provider call or slot", () => {
  const refused = async (s: Awaited<ReturnType<typeof setup>>, response: Response, code: string) => {
    expect(response.status).toBe(RELAY_REFUSED_STATUS);
    expect(await response.json()).toEqual({ error: { code } });
    expect(calls).toEqual([]);
  };

  test("a claim that is missing, forged, or expired", async () => {
    const s = await setup();
    const claim: TurnClaim = { messageId: s.messageId, turn: 0, attempt: 0, provider: "openrouter", format: "openai-chat" };
    for (const token of ["", "a.b", await signRelayClaim(claim, "other"), await signRelayClaim(claim, INTERNAL_KEY, Date.now() - RELAY_CLAIM_TTL_MS)]) {
      await refused(s, await s.post({ token }), "relay_claim");
    }
    vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", "");
    await refused(s, await s.post({ token: await signRelayClaim(claim, "x") }), "relay_claim");
    expect(await s.slots()).toEqual([]);
  });

  test("a provider outside the list, another provider's format, no key, and a body that is no request", async () => {
    const s = await setup();
    for (const options of [
      { claim: { provider: "custom" as never } },
      { claim: { provider: "toString" as never } },
      { claim: { format: "anthropic" as const }, headers: { "x-api-key": PROVIDER_KEY } },
      { headers: { authorization: "" } },
      { body: "{" }, { body: "[]" }, { body: "null" },
      { body: JSON.stringify({ text: "x".repeat(MAX_REQUEST_BYTES) }) },
      { headers: { "content-length": String(MAX_REQUEST_BYTES + 1) } },
    ] as Parameters<typeof s.post>[0][]) {
      await refused(s, await s.post(options), "relay_request");
    }
    expect(await s.slots()).toEqual([]);
  });

  test.each(["completed", "cancelled"] as const)("a reply with status %s", async (status) => {
    const s = await setup(status);
    await refused(s, await s.post(), "relay_ended");
  });

  test("another method", async () => {
    const s = await setup();
    expect((await s.post({ method: "GET" })).status).toBe(404);
    expect(calls).toEqual([]);
  });

  test("one call too many, until a slot is released or a dead relay's expires", async () => {
    const s = await setup();
    const expiresAt = Date.now() + SLOT_TTL_MS;
    const slotIds = await s.t.run((ctx) =>
      Promise.all(Array.from({ length: MAX_OPEN_RELAYS }, () => ctx.db.insert("relaySlots", { messageId: s.messageId, expiresAt }))));
    await refused(s, await s.post(), "relay_full");

    await s.t.mutation(internal.modelRelay.release, { slotId: slotIds[0] });
    const { call, response } = await s.start();
    call.answer(new Response("busy", { status: 503 }));
    expect((await response).status).toBe(503);
    expect(await s.slots()).toHaveLength(MAX_OPEN_RELAYS - 1);

    await s.t.run((ctx) => ctx.db.insert("relaySlots", { messageId: s.messageId, expiresAt }));
    calls = [];
    await refused(s, await s.post(), "relay_full");
    vi.setSystemTime(expiresAt);
    const next = await s.start();
    // The dead ones are gone, not only uncounted.
    expect(await s.slots()).toHaveLength(1);
    next.call.fail(new Error("down"));
    await next.response;
  });
});

test("a claim that a later attempt or turn has passed pays for no call", async () => {
  const s = await setup();
  const write = (turn: number, attempt: number) =>
    s.t.mutation(internal.liveText.write, { messageId: s.messageId, turn, attempt, start: 0, text: "" });
  for (const { passed, claim } of [{ passed: [0, 1], claim: { attempt: 0 } }, { passed: [1, 0], claim: { attempt: 2 } }]) {
    await write(passed[0], passed[1]);
    const response = await s.post({ claim });
    expect(response.status).toBe(RELAY_REFUSED_STATUS);
    expect(await response.json()).toEqual({ error: { code: "relay_ended" } });
  }
  expect(calls).toEqual([]);
  expect(await s.slots()).toEqual([]);
});

test("`room` counts the slots `open` counts, takes none, and answers only the internal key", async () => {
  const s = await setup();
  const room = (now = Date.now(), internalKey = INTERNAL_KEY) => s.t.query(api.modelRelay.room, { internalKey, now });
  const expiresAt = Date.now() + SLOT_TTL_MS;
  const take = (count: number) => s.t.run(async (ctx) => {
    for (let i = 0; i < count; i++) await ctx.db.insert("relaySlots", { messageId: s.messageId, expiresAt });
  });
  await take(MAX_OPEN_RELAYS - 1);
  expect(await room()).toBe(true);
  expect(await s.slots()).toHaveLength(MAX_OPEN_RELAYS - 1);
  await take(1);
  expect(await room()).toBe(false);
  expect(await room(expiresAt)).toBe(true);
  await expect(room(expiresAt, "other")).rejects.toThrow("Invalid internal key");
});

describe("the provider call", () => {
  test.each(PLATFORM_PROVIDER_IDS)("goes where the direct call to %s goes, with only its headers", async (provider) => {
    const s = await setup();
    const format = relayFormat(provider);
    const direct = buildAgentKitModel({ provider, apiKey: PROVIDER_KEY, model: "m" });
    expect(format).toBe(direct.format);
    const key: Record<string, string> = format === "anthropic"
      ? { "x-api-key": PROVIDER_KEY, "anthropic-version": "2023-06-01" }
      : { authorization: `Bearer ${PROVIDER_KEY}` };
    const { call, response } = await s.start({
      claim: { provider, format },
      headers: { ...key, cookie: "a=b", "x-forwarded-for": "1.2.3.4", host: "evil.example" },
      body: JSON.stringify({ ...REQUEST, stream: false, url: "https://evil.example" }),
    });
    expect(call.url).toBe(direct.url);
    expect(call.init).toMatchObject({ method: "POST", redirect: "manual" });
    expect(call.init.headers).toEqual({ "content-type": "application/json", ...key });
    expect(call.body).toEqual({
      ...REQUEST, url: "https://evil.example", stream: true,
      ...(format === "anthropic" ? {} : { stream_options: { include_usage: true } }),
    });
    call.answer(new Response("", { status: 500 }));
    await response;
  });

  test.each([401, 429, 500])("a %i that comes in time passes through unchanged", async (status) => {
    const s = await setup();
    const { call, response } = await s.start();
    // `start` itself moves the clock a little.
    await vi.advanceTimersByTimeAsync(HEADERS_WAIT_MS - 500);
    const body = JSON.stringify({ error: { message: "No", code: status } });
    call.answer(new Response(body, { status, headers: { "content-type": "application/json", "retry-after": "7", "set-cookie": "x=y" } }));
    const passed = await response;
    expect(passed.status).toBe(status);
    expect(await passed.text()).toBe(body);
    expect(Object.fromEntries(passed.headers)).toEqual({ "content-type": "application/json", "retry-after": "7" });
    expect(await s.slots()).toEqual([]);
  });

  test("a redirect or a failed connection is a 502, and says nothing of the request", async () => {
    const s = await setup();
    for (const answer of [
      (call: ProviderCall) => call.answer(new Response(null, { status: 302, headers: { location: "https://evil.example" } })),
      (call: ProviderCall) => call.fail(new Error(`connect failed for ${PROVIDER_KEY}`)),
    ]) {
      calls = [];
      const { call, response } = await s.start();
      answer(call);
      const passed = await response;
      expect(passed.status).toBe(502);
      expect(passed.headers.get("location")).toBeNull();
      expect(await passed.text()).not.toContain(PROVIDER_KEY);
      expect(await s.slots()).toEqual([]);
    }
  });
});

describe("the reply", () => {
  test("is the provider's non-streaming JSON, and its text shows while it is written", async () => {
    const s = await setup();
    const { call, response } = await s.start();
    call.stream();
    const answered = await response;
    expect(answered.status).toBe(200);
    const text = answered.text();
    await call.send(chunk({ role: "assistant", content: "" }));
    expect(await s.live()).toMatchObject({ turn: 0, attempt: 0, start: 0, text: "" });
    await vi.advanceTimersByTimeAsync(500);
    await call.send(chunk({ content: "The first line.\nThe <thi" }));
    expect(await s.live()).toMatchObject({ text: "The first line." });
    expect(await s.slots()).toHaveLength(1);

    await call.send(chunk({ content: "nk>second 🙂" }), ...FINISH);
    await call.end();
    const body = await text;
    expect(JSON.parse(body)).toEqual(replyOf("The first line.\nThe <think>second 🙂"));
    // Written before the reply was handed over, so the run's record comes after it.
    expect(await s.live()).toMatchObject({ text: "The first line.\nThe second 🙂" });
    expect(await s.slots()).toEqual([]);
    expect(console.warn).not.toHaveBeenCalled();
  });

  test("works in the other format too", async () => {
    const s = await setup();
    const { call, response } = await s.start({ claim: { provider: "anthropic", format: "anthropic" }, headers: { "x-api-key": PROVIDER_KEY } });
    call.stream();
    const text = (await response).text();
    const message = { id: "m", type: "message", role: "assistant", content: [], stop_reason: null, usage: { input_tokens: 3, output_tokens: 1 } };
    await call.send(
      { type: "message_start", message },
      { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
      { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "Hello." } },
      { type: "content_block_stop", index: 0 },
      { type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 9 } },
      { type: "message_stop" },
    );
    await call.end();
    expect(JSON.parse(await text)).toEqual({
      ...message, content: [{ type: "text", text: "Hello." }], stop_reason: "end_turn", usage: { input_tokens: 3, output_tokens: 9 },
    });
    expect(await s.live()).toMatchObject({ text: "Hello." });
  });

  test("sends whitespace at least every 15 s, before and after the provider's headers, and only before the JSON", async () => {
    const s = await setup();
    const { call, response } = await s.start();
    await vi.advanceTimersByTimeAsync(HEADERS_WAIT_MS);
    const reader = (await response).body!.getReader();
    const read = async () => new TextDecoder().decode((await reader.read()).value);
    expect(await read()).toBe("\n");
    for (let i = 0; i < 40; i++) {
      if (i === 20) call.stream();
      const next = read();
      await vi.advanceTimersByTimeAsync(15_000);
      expect(await next).toBe("\n");
    }
    await call.send(chunk({ role: "assistant", content: "Hi" }), ...FINISH);
    await call.end();
    let rest = "";
    for (let part = await reader.read(); !part.done; part = await reader.read()) rest += new TextDecoder().decode(part.value);
    expect(rest).toMatch(/^\n*\{.*\}$/);
    expect(JSON.parse(rest)).toEqual(replyOf("Hi"));
  });

  test("a failed live write costs nothing but the live text", async () => {
    const s = await setup();
    const { call, response } = await s.start();
    // The row can't take the text: half an emoji is refused by Convex, and here every write is.
    await s.t.run(async (ctx) => {
      const row = { messageId: s.messageId, projectId: (await ctx.db.get("messages", s.messageId))!.projectId, turn: 0, attempt: 0, start: 0, text: "", updatedAt: 0 };
      await ctx.db.insert("runText", row);
      await ctx.db.insert("runText", row);
    });
    call.stream();
    const text = (await response).text();
    await call.send(chunk({ role: "assistant", content: "Hi" }), ...FINISH);
    await call.end();
    expect(JSON.parse(await text)).toEqual(replyOf("Hi"));
  });

  test("without usage it is still returned, and logged by ids alone", async () => {
    const s = await setup();
    const { call, response } = await s.start();
    call.stream();
    const text = (await response).text();
    await call.send(chunk({ role: "assistant", content: "Hi" }), chunk({}, "stop"), "[DONE]");
    await call.end();
    expect(JSON.parse(await text)).toEqual(replyOf("Hi", {}));
    expect(vi.mocked(console.warn).mock.calls).toEqual([
      ["[model-relay] reply without usage", { messageId: s.messageId, turn: 0, attempt: 0 }],
    ]);
  });
});

describe("a failure after the 200", () => {
  const openai = (error: object) => ({ error: { message: `Bad key ${PROVIDER_KEY}`, ...error } });
  test.each<{ name: string; code: string; final: boolean; act: (call: ProviderCall) => Promise<unknown> | void }>([
    { name: "a late 401", code: "401", final: true, act: (c) => c.answer(new Response(PROVIDER_KEY, { status: 401 })) },
    { name: "a late 400", code: "400", final: true, act: (c) => c.answer(new Response("", { status: 400 })) },
    { name: "a late 422", code: "422", final: false, act: (c) => c.answer(new Response("", { status: 422 })) },
    { name: "a late 429", code: "429", final: false, act: (c) => c.answer(new Response("", { status: 429 })) },
    { name: "a late 500", code: "500", final: false, act: (c) => c.answer(new Response("", { status: 500 })) },
    { name: "a late dropped connection", code: "connection", final: false, act: (c) => c.fail(new Error(PROVIDER_KEY)) },
    { name: "a cut stream", code: "incomplete", final: false, act: async (c) => { c.stream(); await c.send(chunk({ content: "Half" })); await c.end(); } },
    { name: "an unreadable stream", code: "malformed", final: false, act: async (c) => { c.stream(); await c.send("{oops"); } },
    { name: "a 401 in the stream", code: "401", final: true, act: async (c) => { c.stream(); await c.send(openai({ code: 401 })); } },
    { name: "a 502 in the stream", code: "502", final: false, act: async (c) => { c.stream(); await c.send(openai({ code: 502 })); } },
    { name: "an invalid request in the stream", code: "provider_error", final: true, act: async (c) => { c.stream(); await c.send({ type: "error", ...openai({ type: "invalid_request_error" }) }); } },
    ...["tool_use_failed", "json_validate_failed"].map((code) => (
      { name: `${code} in the stream`, code: "provider_error", final: false, act: async (c: ProviderCall) => { c.stream(); await c.send(openai({ type: "invalid_request_error", code })); } }
    )),
    { name: "a 400 in the stream", code: "400", final: true, act: async (c) => { c.stream(); await c.send(openai({ code: 400 })); } },
    ...[["tool_use_failed", false], ["json_validate_failed", false], ["context_length_exceeded", true]].map(([code, final]) => (
      { name: `a 400 around ${code} in the stream`, code: "400", final: final as boolean, act: async (c: ProviderCall) => { c.stream(); await c.send(openai({ code: 400, metadata: { raw: JSON.stringify({ error: { type: "invalid_request_error", code } }) } })); } }
    )),
    { name: "context_length_exceeded in the stream", code: "provider_error", final: true, act: async (c) => { c.stream(); await c.send(openai({ type: "invalid_request_error", code: "context_length_exceeded" })); } },
    { name: "an overload in the stream", code: "provider_error", final: false, act: async (c) => { c.stream(); await c.send({ type: "error", ...openai({ type: "overloaded_error" }) }); } },
    { name: "a reply too large to hold", code: "too_large", final: true, act: async (c) => { c.stream(); await c.send(chunk({ reasoning: "x".repeat(MAX_HELD_BYTES / 2) })); } },
  ])("$name: retry unless it would fail the same way ($code)", async ({ code, final, act }) => {
    const s = await setup();
    const { call, response } = await s.start();
    await vi.advanceTimersByTimeAsync(HEADERS_WAIT_MS);
    const answered = await response;
    expect(answered.status).toBe(200);
    // Convex runs nothing after the body's end, so what is not done by then stays undone.
    let slotsAtEnd: Promise<unknown[]> | undefined;
    const close = ReadableStreamDefaultController.prototype.close;
    vi.spyOn(ReadableStreamDefaultController.prototype, "close").mockImplementation(function (this: ReadableStreamDefaultController) {
      slotsAtEnd = s.slots();
      close.call(this);
    });
    const text = answered.text();
    await act(call);
    const body = await text;
    if (final) {
      const parsed = JSON.parse(body);
      expect(parsed).toEqual({ type: "error", error: { type: "relay_error", message: `${RELAY_FAILED}: ${code}` } });
    } else {
      // No JSON at all: Inngest refuses it and retries the step.
      expect(body.trim()).toBe("");
    }
    expect(vi.mocked(console.warn).mock.calls).toEqual([
      ["[model-relay] reply failed", { messageId: s.messageId, turn: 0, attempt: 0, code, final }],
    ]);
    expect(call.init.signal!.aborted).toBe(true);
    expect(await slotsAtEnd).toEqual([]);
  });
});

describe("while the reply is written", () => {
  test("a Stop closes the provider's request at the next text", async () => {
    const s = await setup();
    const { call, response } = await s.start();
    call.stream();
    const text = (await response).text();
    await vi.advanceTimersByTimeAsync(500);
    await call.send(chunk({ content: "One.\n" }));
    await s.stop();
    await vi.advanceTimersByTimeAsync(500);
    await call.send(chunk({ content: "Two.\n" }));
    expect(call.init.signal!.aborted).toBe(true);
    expect((await text).trim()).toBe("");
    expect(await s.slots()).toEqual([]);
    expect(await s.live()).toBeNull();
    expect((await s.message())?.steps).toMatchObject([{ id: "partial-0", text: "One." }]);
  });

  describe("a Stop charges", () => {
    const CALL = {
      source: "platform" as const, inputTokens: 1_000, cacheReadTokens: 0, inputUsd: 0.01, outputUsdPerMTok: 50,
      before: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, costUsd: 0 },
    };
    const LINE = `${"x".repeat(399)}\n`;
    const secondTry = async () => {
      const s = await setup();
      const begin = () => s.t.mutation(api.credits.startModelCall, { internalKey: INTERNAL_KEY, messageId: s.messageId, call: CALL });
      const say = async (call: ProviderCall, lines: number) => {
        await vi.advanceTimersByTimeAsync(500);
        await call.send(chunk({ content: LINE.repeat(lines) }));
      };
      await begin();
      const first = await s.start();
      first.call.stream();
      // Its caller is gone, and nobody told the relay: it goes on.
      void (await first.response).text();
      await say(first.call, 20);
      expect((await s.live())?.text.length).toBeGreaterThan(7_000);
      calls = [];
      await begin();
      return { ...s, say, first: first.call, charged: () => s.t.run((ctx) => ctx.db.query("creditLedger").collect()) };
    };

    test("the text of the attempt that runs, once", async () => {
      const { start, say, first, stop, charged } = await secondTry();
      const { call, response } = await start({ claim: { attempt: 1 } });
      call.stream();
      void (await response).text();
      await say(first, 5);
      await say(call, 4);
      await say(call, 4);
      await stop();
      await stop();
      // 8 lines of 400 characters, without the last line's end: 799 tokens.
      expect(await charged()).toMatchObject([{ inputTokens: 1_000, outputTokens: 799 }]);
    });

    test.each(["relayed", "direct"])("no text of an abandoned attempt while a %s one has none yet", async (next) => {
      const { t, messageId, start, say, first, live, stop, charged } = await secondTry();
      if (next === "relayed") {
        const { call, response } = await start({ claim: { attempt: 1 } });
        call.stream();
        void (await response).text();
        await flush();
      } else {
        await t.mutation(api.liveText.clear, { internalKey: INTERNAL_KEY, messageId, turn: 0, attempt: 1 });
      }
      await say(first, 5);
      expect(first.init.signal!.aborted).toBe(true);
      expect(await live()).toMatchObject({ attempt: 1, text: "" });
      await stop();
      expect(await charged()).toMatchObject([{ inputTokens: 1_000, outputTokens: 0 }]);
    });
  });

  test.each(["reasoning", "nothing"])("a Stop is noticed too while the model sends %s", async (kind) => {
    const s = await setup();
    const { call, response } = await s.start();
    call.stream();
    const text = (await response).text();
    if (kind === "reasoning") await call.send(chunk({ reasoning: "Hm" }));
    await s.stop();
    await vi.advanceTimersByTimeAsync(RENEW_MS);
    await vi.waitFor(() => expect(call.init.signal!.aborted).toBe(true));
    expect((await text).trim()).toBe("");
  });

  test.each([
    { sends: "text", delta: { content: "Late.\n" }, wait: 500 },
    { sends: "only reasoning", delta: { reasoning: "Hm" }, wait: RENEW_MS },
  ])("a newer attempt closes the request of the one before, which sends $sends", async ({ delta, wait }) => {
    const s = await setup();
    const { call, response } = await s.start();
    call.stream();
    const text = (await response).text();
    await flush();
    await s.t.mutation(internal.liveText.write, { messageId: s.messageId, turn: 0, attempt: 1, start: 0, text: "" });
    await vi.advanceTimersByTimeAsync(500);
    await call.send(chunk(delta));
    await vi.advanceTimersByTimeAsync(wait);
    await vi.waitFor(() => expect(call.init.signal!.aborted).toBe(true));
    await text;
    expect(await s.live()).toMatchObject({ attempt: 1, text: "" });
  });

  test("a caller that leaves closes the request and frees the slot", async () => {
    const s = await setup();
    const { call, response } = await s.start();
    call.stream();
    await (await response).body!.cancel();
    await flush();
    expect(call.init.signal!.aborted).toBe(true);
    await vi.waitFor(async () => expect(await s.slots()).toEqual([]));
  });

  test("the run counts as alive while events arrive, and only then; the slot is kept either way", async () => {
    const s = await setup();
    const { call, response } = await s.start();
    call.stream();
    const text = (await response).text();
    const beats = () => s.t.run((ctx) => ctx.db.query("runLive").first());
    for (let i = 0; i < (2 * HEARTBEAT_MS) / 15_000 + 4; i++) {
      await call.send(chunk({ reasoning: "Hm" }));
      await vi.advanceTimersByTimeAsync(15_000);
    }
    const last = (await beats())!.heartbeatAt;
    expect(Date.now() - last).toBeLessThan(HEARTBEAT_MS + RENEW_MS);
    const message = (await s.message())!;
    expect(Date.now() - lastRunActivity(message._creationTime, message.steps ?? [])).toBeLessThan(STALLED_RUN_MS);

    // A model that hangs behind its provider's signs of life is left to the stalled-run checks.
    for (let i = 0; i < (4 * HEARTBEAT_MS) / 15_000; i++) {
      await call.comment("OPENROUTER PROCESSING");
      await call.send({ type: "ping" });
      await vi.advanceTimersByTimeAsync(15_000);
    }
    expect((await beats())!.heartbeatAt - last).toBeLessThanOrEqual(HEARTBEAT_MS);
    const [slot] = await s.slots();
    expect(slot.expiresAt).toBeGreaterThan(Date.now());
    await call.send(chunk({ role: "assistant", content: "Hi" }), ...FINISH);
    await call.end();
    expect(JSON.parse(await text)).toMatchObject(replyOf("Hi", {}));
  });
});

describe("a call on a user's ChatGPT plan (ADR 0025)", () => {
  const plan = async (more: Partial<PlanClaim> & { tokenFor?: string } = {}) => {
    const s = await setup();
    const { tokenFor = s.messageId, ...fields } = more;
    const claim: PlanClaim = {
      messageId: s.messageId, provider: "chatgpt", apiUrl: "https://api.openai.com/v1", lastTry: false,
      token: await sealForRelay(PROVIDER_KEY, tokenFor, INTERNAL_KEY), ...fields,
    };
    const token = await signRelayClaim(claim, INTERNAL_KEY);
    const options = { token, headers: { authorization: "Bearer none" }, body: JSON.stringify({ ...REQUEST, temperature: 0.3 }) };
    return { ...s, begin: () => s.start(options), post: () => s.post(options) };
  };
  const call1 = { type: "function_call", call_id: "c1", namespace: "codenaya", name: "listFiles", arguments: "{}" };
  const completed = { type: "response.completed", response: { id: "r1", created_at: 1, model: "m", status: "completed", output: [], usage: { input_tokens: 10, output_tokens: 5, total_tokens: 15 } } };

  test("goes to OpenAI with the user's token as a stream, and comes back whole, tool calls included", async () => {
    const s = await plan();
    const { call, response } = await s.begin();
    expect(call.url).toBe("https://api.openai.com/v1/responses");
    expect(call.init.headers).toEqual({ "content-type": "application/json", authorization: `Bearer ${PROVIDER_KEY}` });
    expect(call.body).toEqual({ model: "fake/model", input: [{ role: "user", content: "Private prompt" }], store: false, stream: true });
    call.stream();
    const text = (await response).text();
    await call.send(
      { type: "response.output_item.done", output_index: 0, item: { type: "message", content: [{ type: "output_text", text: "On it." }] } },
      { type: "response.output_item.done", output_index: 1, item: call1 },
    );
    // Longer than a Next function may run.
    await vi.advanceTimersByTimeAsync(400_000);
    expect(await s.slots()).toHaveLength(1);
    await call.send(completed);
    await call.end();
    expect(JSON.parse(await text)).toMatchObject({
      choices: [{ finish_reason: "tool_calls", message: { content: "On it.", tool_calls: [{ id: "c1", type: "function", function: { name: "listFiles", arguments: "{}" } }] } }],
      usage: { prompt_tokens: 10, completion_tokens: 5 },
    });
    expect(await s.live()).toBeNull();
    expect(await s.slots()).toEqual([]);
  });

  test("is not made with a token that was sealed for another message", async () => {
    const response = await (await plan({ tokenFor: "other" })).post();
    expect(response.status).toBe(RELAY_REFUSED_STATUS);
    expect(calls).toEqual([]);
  });

  test("ends on a used-up plan, before the reply and in the middle of it, with nothing of OpenAI's words", async () => {
    const error = { code: LIMIT_CODE, message: "Private prompt" };
    const failed = { type: "error", error: { type: "relay_error", message: `${RELAY_FAILED}: ${LIMIT_CODE}` } };
    const early = await (await plan()).begin();
    early.call.answer(Response.json({ error }, { status: 429 }));
    const answered = await early.response;
    // 200, so Inngest doesn't try again.
    expect(answered.status).toBe(200);
    expect(await answered.json()).toEqual(failed);

    calls = [];
    const late = await (await plan()).begin();
    late.call.stream();
    const text = (await late.response).text();
    await late.call.send({ type: "response.failed", response: { error } });
    expect(JSON.parse(await text)).toEqual(failed);
  });

  test("leaves what may pass to a retry, and tells the run on the last one", async () => {
    for (const lastTry of [false, true]) {
      calls = [];
      const busy = await (await plan({ lastTry })).begin();
      busy.call.answer(Response.json({ error: { code: "rate_limit_exceeded", message: "Private prompt" } }, { status: 429 }));
      const refused = await busy.response;
      expect(refused.status).toBe(lastTry ? 200 : 429);
      expect(await refused.text()).toContain("rate_limit_exceeded");

      calls = [];
      const cut = await (await plan({ lastTry })).begin();
      cut.call.stream();
      const text = (await cut.response).text();
      await cut.call.send({ type: "response.output_item.done", output_index: 0, item: call1 });
      await cut.call.end();
      const body = (await text).trim();
      // No JSON at all is what Inngest tries again.
      if (lastTry) expect(body).toContain(RELAY_FAILED);
      else expect(body).toBe("");

      calls = [];
      const down = await (await plan({ lastTry })).begin();
      down.call.fail(new Error("no route"));
      expect((await down.response).status).toBe(lastTry ? 200 : 502);
    }
  });

  test("hands on a token OpenAI turned down as its status alone", async () => {
    const s = await (await plan()).begin();
    s.call.answer(Response.json({ error: { message: "Private prompt" } }, { status: 401 }));
    expect(await (await s.response).json()).toMatchObject({ error: { message: `${RELAY_FAILED}: 401` } });
  });
});
