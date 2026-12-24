import {
  FAKE_TOKEN_PURPOSE,
  FAKE_PROVIDER_PATH,
  FAKE_TOKEN_HEADER,
} from "../src/features/ai-providers/server/fake-provider";
import { httpAction } from "./_generated/server";

/**
 * THROWAWAY BRANCH, never merge. Answers model calls in both providers' formats, by a scenario in the
 * newest `[fake:<scenario>]` or `[fake:<scenario>:<seconds>]` of the request:
 * long (330 s of text), steady (120 s of text), hold (short text, then open for 60 s),
 * error (a retriable error after 5 s of text), refuse (a final error after 5 s of text).
 * A call without tools (a title) is answered at once. A call that doesn't stream (the direct way)
 * gets the whole text after at most `DIRECT_MAX_S`, without the error: that is the last try.
 */
const SECONDS: Record<string, number> = { long: 330, steady: 120, hold: 60, error: 5, refuse: 5 };
/** It always ends by itself, whatever the prompt asks for. */
const MAX_S = 450;
const DIRECT_MAX_S = 15;
const HOLD_LINES = 3;
const INPUT_TOKENS = 20_000;

const encoder = new TextEncoder();
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const line = (n: number) => `Line ${n} of the test reply, sent once a second.\n`;
const textOf = (scenario: string, seconds: number) =>
  Array.from({ length: scenario === "hold" ? HOLD_LINES : seconds }, (_, i) => line(i + 1)).join("");
/** Four characters a token, like the app's own estimate. */
const tokens = (text: string) => Math.ceil(text.length / 4);

async function hasToken(request: Request) {
  const internalKey = process.env.CODENAYA_CONVEX_INTERNAL_KEY;
  const given = request.headers.get(FAKE_TOKEN_HEADER);
  if (!internalKey || !given || !/^[0-9a-f]{64}$/.test(given)) return false;
  const key = await crypto.subtle.importKey("raw", encoder.encode(internalKey), { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
  const bytes = Uint8Array.from(given.match(/../g)!, (hex) => parseInt(hex, 16));
  return await crypto.subtle.verify("HMAC", key, bytes, encoder.encode(FAKE_TOKEN_PURPOSE));
}

export const fakeModelCall = httpAction(async (_ctx, request) => {
  if (!(await hasToken(request))) return new Response(null, { status: 404 });
  const anthropic = new URL(request.url).pathname === `${FAKE_PROVIDER_PATH}/messages`;
  const raw = await request.text();
  const { model, stream, tools } = JSON.parse(raw) as { model: string; stream?: boolean; tools?: unknown[] };
  const [, asked = "none", given] = [...raw.matchAll(/\[fake:([a-z]+)(?::(\d+))?\]/g)].at(-1) ?? [];
  const scenario = tools?.length && asked in SECONDS ? asked : "none";
  const seconds = Math.min(given ? Number(given) : (SECONDS[scenario] ?? 0), MAX_S);
  const whole = scenario === "none" ? (tools?.length ? "Done." : "Fake title") : textOf(scenario, seconds);
  // No text of the request: only what the test needs to count calls.
  console.log("[fake-provider] call", { scenario, seconds, stream: Boolean(stream), anthropic });

  if (!stream) {
    await wait(Math.min(seconds, DIRECT_MAX_S) * 1000);
    return Response.json(
      anthropic
        ? {
            id: "msg_fake", type: "message", role: "assistant", model, stop_reason: "end_turn", stop_sequence: null,
            content: [{ type: "text", text: whole }],
            usage: { input_tokens: INPUT_TOKENS, output_tokens: tokens(whole), cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
          }
        : {
            id: "gen_fake", object: "chat.completion", model,
            choices: [{ index: 0, message: { role: "assistant", content: whole }, finish_reason: "stop" }],
            usage: { prompt_tokens: INPUT_TOKENS, completion_tokens: tokens(whole), total_tokens: INPUT_TOKENS + tokens(whole) },
          },
    );
  }

  let gone = false;
  const body = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (data: { type?: string } | string) => {
        if (gone) return;
        const name = typeof data === "object" && data.type ? `event: ${data.type}\n` : "";
        try {
          controller.enqueue(encoder.encode(`${name}data: ${typeof data === "string" ? data : JSON.stringify(data)}\n\n`));
        } catch {
          gone = true;
        }
      };
      const chunk = (delta: object, finish_reason: string | null = null) =>
        send({ id: "gen_fake", object: "chat.completion.chunk", model, choices: [{ index: 0, delta, finish_reason }] } as object);
      const say = (text: string) =>
        anthropic ? send({ type: "content_block_delta", index: 0, delta: { type: "text_delta", text } } as object) : chunk({ content: text });

      if (anthropic) {
        send({
          type: "message_start",
          message: {
            id: "msg_fake", type: "message", role: "assistant", model, content: [], stop_reason: null, stop_sequence: null,
            usage: { input_tokens: INPUT_TOKENS, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
          },
        } as object);
        send({ type: "content_block_start", index: 0, content_block: { type: "text", text: "" } } as object);
      } else chunk({ role: "assistant", content: "" });

      const lines = whole.match(/[^\n]*\n|[^\n]+$/g) ?? [];
      for (let second = 0; second < Math.max(seconds, lines.length) && !gone; second++) {
        if (second < lines.length) say(lines[second]);
        else if (second % 10 === 0) send(anthropic ? { type: "ping" } : { id: "gen_fake", object: "chat.completion.chunk", model, choices: [] } as object);
        if (seconds) await wait(1000);
      }

      if (scenario === "error" || scenario === "refuse") {
        const final = scenario === "refuse";
        send(anthropic
          ? { type: "error", error: { type: final ? "invalid_request_error" : "overloaded_error", message: "Fake error" } } as object
          : { error: { code: final ? 400 : 502, message: "Fake error" } } as object);
      } else if (anthropic) {
        send({ type: "content_block_stop", index: 0 } as object);
        send({ type: "message_delta", delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: tokens(whole) } } as object);
        send({ type: "message_stop" });
      } else {
        chunk({}, "stop");
        send({
          id: "gen_fake", object: "chat.completion.chunk", model, choices: [],
          usage: { prompt_tokens: INPUT_TOKENS, completion_tokens: tokens(whole), total_tokens: INPUT_TOKENS + tokens(whole) },
        } as object);
        send("[DONE]");
      }
      console.log("[fake-provider] end", { scenario, gone });
      try {
        controller.close();
      } catch {
        // The caller left.
      }
    },
    cancel() {
      gone = true;
    },
  });
  return new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } });
});
