import { describe, expect, it } from "vitest";

import { usageOfResponse } from "@/features/billing/credits";
import { hitOutputLimit } from "@/features/conversations/inngest/lib/output-limit";

import { createStreamAssembler, StreamAssemblyError, type StreamFormat } from "./stream-assembler";

type Fields = Record<string, unknown>;

const SPLIT_TEXT = "Résumé 🎉 日本語\nline two, \"quoted\"";
/** `text` in pieces of two characters, never splitting one (a provider sends whole ones). */
const pieces = (text: string) => [...text].reduce<string[]>((all, char, i) => {
  if (i % 2) all[all.length - 1] += char;
  else all.push(char);
  return all;
}, []);

const sse = (events: (Fields | string)[], eol = "\n") => events.map((event) => {
  const data = typeof event === "string" ? event : JSON.stringify(event);
  const name = typeof event === "string" || !event.type ? "" : `event: ${event.type}${eol}`;
  return `${name}data: ${data}${eol}${eol}`;
}).join("");

function assemble(format: StreamFormat, stream: string, chunkBytes = Infinity, maxHeldBytes?: number) {
  const assembler = createStreamAssembler(format, maxHeldBytes);
  const bytes = new TextEncoder().encode(stream);
  for (let at = 0; at < bytes.length; at += chunkBytes) assembler.push(bytes.subarray(at, at + chunkBytes));
  return assembler.finish();
}

const failureOf = (work: () => unknown) => {
  try {
    work();
  } catch (error) {
    return error as StreamAssemblyError;
  }
  throw new Error("Expected it to throw");
};

// ─── OpenAI Chat Completions ───

const HEAD = { id: "gen-1", created: 1700000000, model: "anthropic/claude-x", provider: "Anthropic" };
const chunk = (delta: Fields, finish: string | null = null, index = 0): Fields => ({
  ...HEAD,
  object: "chat.completion.chunk",
  obfuscation: "x9",
  choices: [{ index, delta, finish_reason: finish }],
  usage: null,
});
const OPENAI_USAGE = {
  prompt_tokens: 1200, completion_tokens: 80, total_tokens: 1280,
  prompt_tokens_details: { cached_tokens: 1000 }, completion_tokens_details: { reasoning_tokens: 30 },
};
const openAiUsage = { ...HEAD, object: "chat.completion.chunk", choices: [], usage: OPENAI_USAGE };
const callArgs = JSON.stringify({ path: "a.ts", content: SPLIT_TEXT });

const openAiEvents = [
  chunk({ role: "assistant", content: "" }),
  ...pieces("Let me think 🤔").map((reasoning) => chunk({
    role: "assistant", content: "", reasoning,
    reasoning_details: [{ type: "reasoning.text", index: 0, text: reasoning }],
  })),
  chunk({ reasoning_details: [{ type: "reasoning.text", index: 0, signature: "sig==" }] }),
  ...pieces(SPLIT_TEXT).map((content) => chunk({ content })),
  chunk({ tool_calls: [{ index: 0, id: "call_a", type: "function", function: { name: "editFile", arguments: "" } }] }),
  chunk({ tool_calls: [{ index: 1, id: "call_b", type: "function", function: { name: "readFile", arguments: "" } }] }),
  // Two calls growing side by side; some hosts repeat an empty id and name.
  ...pieces(callArgs).map((args) => chunk({ tool_calls: [
    { index: 1, id: "", function: { name: "", arguments: args } },
    { index: 0, function: { arguments: args } },
  ] })),
  chunk({}, "tool_calls"),
  openAiUsage,
  "[DONE]",
];
const openAiReply = {
  ...HEAD,
  object: "chat.completion",
  choices: [{
    index: 0,
    finish_reason: "tool_calls",
    message: {
      role: "assistant",
      content: SPLIT_TEXT,
      reasoning: "Let me think 🤔",
      reasoning_details: [{ type: "reasoning.text", index: 0, text: "Let me think 🤔", signature: "sig==" }],
      tool_calls: [
        { id: "call_a", type: "function", function: { name: "editFile", arguments: callArgs } },
        { id: "call_b", type: "function", function: { name: "readFile", arguments: callArgs } },
      ],
    },
  }],
  usage: OPENAI_USAGE,
};

// ─── Anthropic Messages ───

const start = {
  type: "message_start",
  message: {
    id: "msg_1", type: "message", role: "assistant", model: "claude-x", content: [], stop_reason: null, stop_sequence: null,
    usage: { input_tokens: 20, cache_read_input_tokens: 900, cache_creation_input_tokens: 50, output_tokens: 1 },
  },
};
const block = (index: number, content_block: Fields, deltas: Fields[]) => [
  { type: "content_block_start", index, content_block },
  ...deltas.map((delta) => ({ type: "content_block_delta", index, delta })),
  { type: "content_block_stop", index },
];
const toolBlock = (index: number, id: string, json: string) => block(
  index, { type: "tool_use", id, name: "editFile", input: {} },
  ["", ...pieces(json)].map((partial_json) => ({ type: "input_json_delta", partial_json })),
);
const end = (stop_reason: string) => [
  { type: "message_delta", delta: { stop_reason, stop_sequence: null }, usage: { output_tokens: 80 } },
  { type: "message_stop" },
];
const anthropicEvents = [
  start,
  ...block(0, { type: "thinking", thinking: "", signature: "" }, [
    ...pieces("Hmm 🤔 日本").map((thinking) => ({ type: "thinking_delta", thinking })),
    { type: "signature_delta", signature: "sig==" },
  ]),
  { type: "ping" },
  ...block(1, { type: "text", text: "" }, pieces(SPLIT_TEXT).map((text) => ({ type: "text_delta", text }))),
  { type: "some_later_event", index: 1 },
  ...toolBlock(2, "toolu_a", callArgs),
  ...toolBlock(3, "toolu_b", ""),
  ...end("tool_use"),
];
const anthropicReply = {
  ...start.message,
  stop_reason: "tool_use",
  content: [
    { type: "thinking", thinking: "Hmm 🤔 日本", signature: "sig==" },
    { type: "text", text: SPLIT_TEXT },
    { type: "tool_use", id: "toolu_a", name: "editFile", input: JSON.parse(callArgs) },
    { type: "tool_use", id: "toolu_b", name: "editFile", input: {} },
  ],
  usage: { ...start.message.usage, output_tokens: 80 },
};

const FORMATS = [
  { format: "openai-chat" as const, events: openAiEvents, reply: openAiReply },
  { format: "anthropic" as const, events: anthropicEvents, reply: anthropicReply },
];

describe.each(FORMATS)("createStreamAssembler: $format", ({ format, events, reply }) => {
  it.each([
    ["LF", "\n"],
    ["CRLF", "\r\n"],
    ["CR", "\r"],
  ])("rebuilds the non-streaming reply whatever the chunk size (%s)", (_name, eol) => {
    // One byte at a time splits every multi-byte character and line ending.
    for (const size of [1, 2, 3, 7, 64, 1000, Infinity]) {
      expect(JSON.parse(assemble(format, sse(events, eol), size))).toEqual(reply);
    }
  });

  it("ignores comments a provider sends to keep the connection open", () => {
    const stream = sse(events).replaceAll("data: ", ": PROCESSING\n\ndata: ");
    expect(JSON.parse(assemble(format, stream, 5))).toEqual(reply);
  });

  it("refuses a stream cut anywhere before its finishing event", () => {
    const stream = sse(events);
    // The last event only counts once its line is whole.
    for (let length = 0; length < stream.trimEnd().length; length += 13) {
      expect(failureOf(() => assemble(format, stream.slice(0, length))).code).toBe("incomplete");
    }
  });

  it("accepts a last event without a line ending", () => {
    expect(JSON.parse(assemble(format, sse(events).trimEnd(), 5))).toEqual(reply);
  });

  it("refuses a reply over the cap, and stays refused", () => {
    const assembler = createStreamAssembler(format, 2000);
    const bytes = new TextEncoder().encode(sse(events));
    expect(failureOf(() => assembler.push(bytes)).code).toBe("too_large");
    expect(failureOf(() => assembler.push(new Uint8Array())).code).toBe("too_large");
    expect(failureOf(() => assembler.finish()).code).toBe("too_large");
  });

  it("refuses one endless line, which never becomes an event", () => {
    const assembler = createStreamAssembler(format, 2000);
    const bytes = new TextEncoder().encode(`data: ${"x".repeat(500)}`);
    expect(failureOf(() => { for (;;) assembler.push(bytes); }).code).toBe("too_large");
  });

  it("refuses an event that is not JSON, without repeating it", () => {
    const failure = failureOf(() => assemble(format, `${sse(events.slice(0, 3))}data: {"secret\n\n`));
    expect(failure.code).toBe("malformed");
    expect(failure.message).not.toContain("secret");
  });
});

describe("createStreamAssembler: OpenAI details", () => {
  it("keeps usage and the output-limit cut-off readable by the run", () => {
    const cutOff = assemble("openai-chat", sse([
      chunk({ role: "assistant", content: null, tool_calls: [
        { index: 0, id: "c", type: "function", function: { name: "editFile", arguments: '{"path":"a' } },
      ] }),
      chunk({}, "length"),
      openAiUsage,
      "[DONE]",
    ]));
    expect(hitOutputLimit(cutOff)).toBe(true);
    expect(usageOfResponse(cutOff)).toEqual({ inputTokens: 1200, outputTokens: 80, cacheReadTokens: 1000, cacheWriteTokens: 0 });
    expect(JSON.parse(cutOff).choices[0].message).toMatchObject({ content: null, tool_calls: [{ function: { arguments: '{"path":"a' } }] });
  });

  it("keeps several choices apart", () => {
    const reply = JSON.parse(assemble("openai-chat", sse([
      chunk({ content: "b" }, null, 1), chunk({ content: "a" }), chunk({}, "stop"), chunk({}, "stop", 1), "[DONE]",
    ])));
    expect(reply.choices.map((c: { message: Fields }) => c.message.content)).toEqual(["a", "b"]);
  });

  it("refuses [DONE] without a finish reason", () => {
    expect(failureOf(() => assemble("openai-chat", sse([chunk({ content: "a" }), "[DONE]"]))).code).toBe("incomplete");
  });

  it("refuses a stream without choices", () => {
    expect(failureOf(() => assemble("openai-chat", sse([openAiUsage, "[DONE]"]))).code).toBe("incomplete");
  });

  it("refuses text that is not a string", () => {
    for (const delta of [
      { content: [{ type: "text", text: "a" }] },
      { tool_calls: [{ index: 0, id: "a", function: { name: "x", arguments: { p: 1 } } }] },
    ]) {
      expect(failureOf(() => assemble("openai-chat", sse([chunk(delta), chunk({}, "stop"), "[DONE]"]))).code).toBe("malformed");
    }
  });

  it("keeps a reasoning detail without an index as its own entry", () => {
    const [indexed, first, second] = [
      { type: "reasoning.text", index: 0, text: "a" }, { type: "reasoning.text", text: "b" }, { type: "reasoning.encrypted", data: "c" },
    ];
    const reply = JSON.parse(assemble("openai-chat", sse([
      ...[first, indexed, second].map((detail) => chunk({ reasoning_details: [detail] })), chunk({ content: "ok" }, "stop"), "[DONE]",
    ])));
    expect(reply.choices[0].message.reasoning_details).toEqual([indexed, first, second]);
  });

  /** The reply's calls as [id, name, arguments], from pieces of [index, id, name, arguments], one per event. */
  const callsOf = (...parts: [number | undefined, string | undefined, string | undefined, string][]) => JSON.parse(assemble("openai-chat", sse([
    ...parts.map(([index, id, name, args]) => chunk({ tool_calls: [{ index, id, function: { name, arguments: args } }] })),
    chunk({}, "tool_calls"),
    "[DONE]",
  ]))).choices[0].message.tool_calls.map((call: { id: string; function: Fields }) => [call.id, call.function.name, call.function.arguments]);

  it.each<[string, Parameters<typeof callsOf>, string[][]]>([
    ["starts a call at a new id without an index",
      [[undefined, "a", "x", "{}"], [undefined, "b", "y", '{"p"'], [undefined, undefined, undefined, ":1}"], [undefined, "a", "x", " "]],
      [["a", "x", "{} "], ["b", "y", '{"p":1}']]],
    ["continues an indexed call without index or id",
      [[0, "a", "x", '{"p"'], [undefined, "", "", ":1}"]],
      [["a", "x", '{"p":1}']]],
    ["starts a call at another id on a used index, and continues the newest there",
      [[0, "a", "x", ""], [0, "b", "y", '{"p"'], [1, "c", "z", "{}"], [0, undefined, undefined, ":1}"], [0, "a", undefined, "{}"]],
      [["a", "x", "{}"], ["b", "y", '{"p":1}'], ["c", "z", "{}"]]],
    ["keeps calls with and without an index apart",
      [[0, "a", "x", "{"], [undefined, "b", "y", "{}"], [0, undefined, undefined, "}"]],
      [["a", "x", "{}"], ["b", "y", "{}"]]],
    ["takes an id that comes after the call's first piece",
      [[0, undefined, "x", "{"], [0, "a", undefined, "}"]],
      [["a", "x", "{}"]]],
  ])("%s", (_name, parts, calls) => {
    expect(callsOf(...parts)).toEqual(calls);
  });

  it("refuses a piece of a tool call it cannot place", () => {
    // Nothing to continue.
    expect(failureOf(() => callsOf([undefined, undefined, "x", "{}"])).code).toBe("malformed");
    // Another name without an id is another call: merged, the first would be lost.
    expect(failureOf(() => callsOf([undefined, "a", "x", ""], [undefined, undefined, "y", "{}"])).code).toBe("malformed");
    expect(failureOf(() => callsOf([0, "a", "x", ""], [0, undefined, "y", "{}"])).code).toBe("malformed");
  });

  it("throws the provider's error sent mid-stream", () => {
    const error = { code: 502, message: "Upstream went away" };
    const failure = failureOf(() => assemble("openai-chat", sse([
      chunk({ content: "Hal" }), { ...chunk({ content: "" }, "error"), error }, "[DONE]",
    ])));
    expect(failure).toMatchObject({ code: "provider_error", message: "Upstream went away", providerError: error });
    expect(failureOf(() => assemble("openai-chat", sse([chunk({}, "error"), "[DONE]"]))).code).toBe("provider_error");
  });
});

describe("createStreamAssembler: Anthropic details", () => {
  it("counts running usage once, cache tokens included", () => {
    expect(usageOfResponse(assemble("anthropic", sse(anthropicEvents))))
      .toEqual({ inputTokens: 970, outputTokens: 80, cacheReadTokens: 900, cacheWriteTokens: 50 });
  });

  it("gives a tool call cut off at the output limit an empty input", () => {
    const reply = assemble("anthropic", sse([start, ...toolBlock(0, "toolu_a", '{"path":"a'), ...end("max_tokens")]));
    expect(hitOutputLimit(reply)).toBe(true);
    expect(JSON.parse(reply).content[0].input).toEqual({});
  });

  it("refuses broken tool input on a reply that was not cut off", () => {
    const stream = sse([start, ...toolBlock(0, "toolu_a", '{"path":"a'), ...end("tool_use")]);
    expect(failureOf(() => assemble("anthropic", stream)).code).toBe("malformed");
  });

  it("refuses a kind of delta it does not know", () => {
    const stream = sse([start, ...block(0, { type: "text", text: "" }, [{ type: "new_delta", new: "x" }]), ...end("end_turn")]);
    expect(failureOf(() => assemble("anthropic", stream)).code).toBe("malformed");
  });

  it("refuses text that is not a string", () => {
    for (const [content_block, delta] of [
      [{ type: "text", text: "" }, { type: "text_delta", text: ["a"] }],
      [{ type: "tool_use", id: "t", name: "x", input: {} }, { type: "input_json_delta", partial_json: { p: 1 } }],
    ]) {
      // At the output limit broken tool input is let through, so only the check on the piece refuses it.
      const stream = sse([start, ...block(0, content_block, [delta]), ...end("max_tokens")]);
      expect(failureOf(() => assemble("anthropic", stream)).code).toBe("malformed");
    }
  });

  it("refuses message_stop without a stop reason", () => {
    const stream = sse([start, ...block(0, { type: "text", text: "Hal" }, []), { type: "message_stop" }]);
    expect(failureOf(() => assemble("anthropic", stream)).code).toBe("incomplete");
  });

  it("collects citations", () => {
    const citations = [{ type: "char_location", cited_text: "a" }, { type: "char_location", cited_text: "b" }];
    const stream = sse([
      start,
      ...block(0, { type: "text", text: "", citations: [] }, citations.map((citation) => ({ type: "citations_delta", citation }))),
      ...end("end_turn"),
    ]);
    expect(JSON.parse(assemble("anthropic", stream)).content[0].citations).toEqual(citations);
  });

  it("throws the provider's error sent mid-stream", () => {
    const error = { type: "overloaded_error", message: "Overloaded" };
    expect(failureOf(() => assemble("anthropic", sse([start, { type: "error", error }]))))
      .toMatchObject({ code: "provider_error", message: "Overloaded", providerError: error });
  });
});
