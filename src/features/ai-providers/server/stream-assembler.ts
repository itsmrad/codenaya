import { createParser } from "eventsource-parser";

/**
 * Turns a provider's streamed reply back into the JSON body its non-streaming call
 * returns, so everything that reads a raw response (AgentKit's parsers, usage, reasoning,
 * the output-limit check) works the same on both. Runs in the Convex runtime: no Node APIs.
 *
 * OpenAI Chat Completions reports usage only when the request asks for
 * `stream_options: { include_usage: true }`.
 */

/** AgentKit's names for the two formats `buildAgentKitModel` uses. */
export type StreamFormat = "openai-chat" | "anthropic";

/**
 * Most memory a reply may take, in a Convex action's 64 MiB: at the end, the reply and its
 * JSON are held at once. Room for about 160k tokens of one-token events with their reasoning
 * sent twice, as OpenRouter does.
 */
export const MAX_HELD_BYTES = 24 * 1024 * 1024;

/** What one kept piece of text costs on top of its characters. */
const PIECE_OVERHEAD_BYTES = 64;

export class StreamAssemblyError extends Error {
  constructor(
    readonly code: "provider_error" | "incomplete" | "too_large" | "malformed",
    message: string,
    /** The provider's own error object, on `provider_error`. */
    readonly providerError?: unknown,
  ) {
    super(message);
    this.name = "StreamAssemblyError";
  }
}

type Fields = Record<string, unknown>;
/** Counts a value that will be held until the end, and returns it. */
type Keep = <T>(value: T) => T;

interface Assembly {
  onData(data: Fields): void;
  /** The whole reply, or undefined while its finishing event is missing. */
  result(): Fields | undefined;
}

const byIndex = <T>(items: Map<number, T>) => [...items].sort(([a], [b]) => a - b).map(([, item]) => item);

/** The item at a delta's `index`, made on first sight. A delta without one could join the wrong item. */
function itemAt<T>(items: Map<number, T>, index: unknown, create: () => T): T {
  if (typeof index !== "number") throw new StreamAssemblyError("malformed", "The stream sent a part without its index");
  let item = items.get(index);
  if (item === undefined) items.set(index, (item = create()));
  return item;
}

/** Adds a delta's fields: text in `appended` grows, arrays extend, anything else is set. Empty values never overwrite. */
function merge(target: Fields, delta: Fields, keep: Keep, appended: string[] = []) {
  for (const [key, value] of Object.entries(delta)) {
    if (value === null || value === undefined || value === "") target[key] ??= value ?? null;
    else if (appended.includes(key)) target[key] = ((target[key] as string | null) ?? "") + keep(value);
    else if (Array.isArray(value)) target[key] = [...((target[key] as unknown[] | null) ?? []), ...keep(value)];
    else if (target[key] !== value) target[key] = keep(value);
  }
}

interface OpenAiDelta extends Fields {
  tool_calls?: (Fields & { index?: number; function?: Fields })[] | null;
  reasoning_details?: (Fields & { index?: number })[] | null;
}

function openAiAssembly(keep: Keep): Assembly {
  let head: Fields | undefined;
  let usage: unknown;
  let done = false;
  const choices = new Map<number, {
    fields: Fields;
    message: Fields;
    toolCalls: Map<number, { fields: Fields; fn: Fields }>;
    reasoning: Map<number, Fields>;
  }>();

  return {
    onData(data) {
      if (data.done) {
        done = true;
        return;
      }
      const { choices: deltas, usage: total, ...rest } = data;
      delete rest.obfuscation; // Random padding the non-streaming reply doesn't have.
      head ??= keep(rest);
      if (total) usage = total;
      for (const { index, delta, ...fields } of (deltas ?? []) as (Fields & { delta?: OpenAiDelta | null })[]) {
        if (fields.finish_reason === "error") throw providerFailure(fields.error);
        const choice = itemAt(choices, index, () =>
          keep({ fields: {}, message: {}, toolCalls: new Map(), reasoning: new Map() }));
        merge(choice.fields, fields, keep);
        const { tool_calls, reasoning_details, ...message } = delta ?? {};
        merge(choice.message, message, keep, ["content", "refusal", "reasoning", "reasoning_content"]);
        for (const { index: at, function: fn, ...call } of tool_calls ?? []) {
          const toolCall = itemAt(choice.toolCalls, at, () => keep({ fields: {}, fn: {} }));
          merge(toolCall.fields, call, keep);
          merge(toolCall.fn, fn ?? {}, keep, ["arguments"]);
        }
        for (const detail of reasoning_details ?? []) {
          merge(itemAt(choice.reasoning, detail.index, () => keep({})), detail, keep, ["text", "summary", "data"]);
        }
      }
    },
    result() {
      if (!done || !choices.size || byIndex(choices).some(({ fields }) => !fields.finish_reason)) return undefined;
      return {
        ...head,
        object: "chat.completion",
        choices: [...choices.keys()].sort((a, b) => a - b).map((index) => {
          const { fields, message, toolCalls, reasoning } = choices.get(index)!;
          return {
            index,
            ...fields,
            message: {
              ...message,
              // A reply of tool calls alone has no content; its stream opens with an empty one.
              content: message.content || (toolCalls.size ? null : ""),
              ...(toolCalls.size && {
                tool_calls: byIndex(toolCalls).map((call) => ({ ...call.fields, function: call.fn })),
              }),
              ...(reasoning.size && { reasoning_details: byIndex(reasoning) }),
            },
          };
        }),
        ...(usage ? { usage } : {}),
      };
    },
  };
}

/** The field of a content block each Anthropic delta type extends. */
const ANTHROPIC_DELTA_FIELDS = {
  text_delta: "text",
  thinking_delta: "thinking",
  signature_delta: "signature",
} as const;

function anthropicAssembly(keep: Keep): Assembly {
  let message: Fields | undefined;
  let usage: Fields = {};
  let done = false;
  const blocks = new Map<number, { fields: Fields; inputJson: string }>();

  return {
    onData(data) {
      switch (data.type) {
        case "message_start":
          message = keep(data.message as Fields);
          usage = { ...(message.usage as Fields) };
          return;
        case "content_block_start":
          itemAt(blocks, data.index, () => ({ fields: keep(data.content_block as Fields), inputJson: "" }));
          return;
        case "content_block_delta": {
          const block = itemAt(blocks, data.index, () => {
            throw new StreamAssemblyError("malformed", "The stream continued a block it never started");
          });
          const delta = data.delta as Fields & { type: string };
          if (delta.type === "input_json_delta") block.inputJson += keep(delta.partial_json as string);
          else if (delta.type === "citations_delta") merge(block.fields, { citations: [delta.citation] }, keep);
          else {
            const field = ANTHROPIC_DELTA_FIELDS[delta.type as keyof typeof ANTHROPIC_DELTA_FIELDS];
            // Skipping it would pass a reply with a missing part off as whole.
            if (!field) throw new StreamAssemblyError("malformed", "The stream sent an unknown kind of delta");
            merge(block.fields, { [field]: delta[field] }, keep, [field]);
          }
          return;
        }
        case "message_delta":
          merge(message!, data.delta as Fields, keep);
          // Running totals, not increments.
          merge(usage, (data.usage ?? {}) as Fields, keep);
          return;
        case "message_stop":
          done = true;
      }
      // Anything else (`ping`, `content_block_stop`, event types added later) carries no part of the reply.
    },
    result() {
      if (!done || !message?.stop_reason) return undefined;
      const cutOff = message.stop_reason === "max_tokens";
      return {
        ...message,
        content: byIndex(blocks).map(({ fields, inputJson }) =>
          inputJson ? { ...fields, input: parseInput(inputJson, cutOff) } : fields),
        usage,
      };
    },
  };
}

/** A tool call's input. Cut off at the output limit it can't be parsed; the run refuses that call (`markCutOffCalls`). */
function parseInput(json: string, cutOff: boolean): unknown {
  try {
    return JSON.parse(json);
  } catch {
    if (cutOff) return {};
    throw new StreamAssemblyError("malformed", "The stream sent a tool call whose input is not JSON");
  }
}

function providerFailure(error: unknown) {
  const message = (error as { message?: unknown } | undefined)?.message;
  return new StreamAssemblyError(
    "provider_error",
    typeof message === "string" && message ? message : "The provider failed while it was replying",
    error,
  );
}

/**
 * Feed `push` the response's bytes as they come, then `finish` returns the JSON body.
 * Both throw `StreamAssemblyError`: a reply that failed, ended early or grew past
 * `maxHeldBytes` is never returned, and an assembler that threw keeps throwing.
 */
export function createStreamAssembler(format: StreamFormat, maxHeldBytes = MAX_HELD_BYTES) {
  let held = 0;
  /** Characters read since the last whole event: what the parser may be holding. */
  let pending = 0;
  let failure: StreamAssemblyError | undefined;

  const checkSize = () => {
    if (held + pending * 2 > maxHeldBytes) throw new StreamAssemblyError("too_large", "The reply is too large to assemble");
  };
  const keep: Keep = (value) => {
    // Its length as JSON, so the final body is bounded too.
    held += JSON.stringify(value).length * 2 + PIECE_OVERHEAD_BYTES;
    checkSize();
    return value;
  };
  const assembly = format === "anthropic" ? anthropicAssembly(keep) : openAiAssembly(keep);
  const parser = createParser({
    onEvent({ data }) {
      pending = 0;
      const parsed = data === "[DONE]" ? { done: true } : (JSON.parse(data) as Fields);
      if (parsed.error) throw providerFailure(parsed.error);
      assembly.onData(parsed);
    },
  });
  const decoder = new TextDecoder();

  const guarded = <T>(work: () => T): T => {
    if (failure) throw failure;
    try {
      return work();
    } catch (error) {
      failure = error instanceof StreamAssemblyError
        ? error
        : new StreamAssemblyError("malformed", "The stream sent an event that could not be read");
      throw failure;
    }
  };
  const feed = (text: string) => {
    pending += text.length;
    parser.feed(text);
    checkSize();
  };

  return {
    push: (bytes: Uint8Array) => guarded(() => feed(decoder.decode(bytes, { stream: true }))),
    finish: () => guarded(() => {
      // The newline completes a last event whose own line ending is a lone CR.
      feed(`${decoder.decode()}\n`);
      const reply = assembly.result();
      if (!reply) throw new StreamAssemblyError("incomplete", "The stream ended before the reply was finished");
      return JSON.stringify(reply);
    }),
  };
}
