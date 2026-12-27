import { describe, expect, it } from "vitest";

import { createStreamAssembler } from "../stream-assembler";
import { responseEvents, sse } from "./fake-openai.mock";
import { LIMIT_CODE, chatGptFailure, planFailure } from "./failures";
import { toResponsesRequest } from "./responses-request";

describe("the request for a ChatGPT plan", () => {
  it("carries the chat, the tools in a namespace, and none of the fields OpenAI refuses", () => {
    const parameters = { type: "object", properties: { path: { type: "string" } } };
    expect(toResponsesRequest({
      model: "model-a",
      temperature: 0.2, max_tokens: 10, max_completion_tokens: 10, metadata: { a: "b" }, stream_options: {}, user: "u",
      messages: [
        { role: "system", content: "You build apps." },
        { role: "user", content: [{ type: "text", text: "Look" }, { type: "image_url", image_url: { url: "data:image/png;base64,AA" } }] },
        { role: "assistant", content: "Reading.", tool_calls: [{ id: "c1", function: { name: "readFile", arguments: '{"path":"a"}' } }] },
        { role: "tool", tool_call_id: "c1", content: "file a" },
        { role: "system", content: "Hurry." },
      ],
      tools: [{ function: { name: "readFile", description: "Reads", parameters } }],
      tool_choice: { type: "function", function: { name: "readFile" } },
      parallel_tool_calls: false,
    } as Parameters<typeof toResponsesRequest>[0])).toEqual({
      model: "model-a",
      instructions: "You build apps.",
      input: [
        { role: "user", content: [{ type: "input_text", text: "Look" }, { type: "input_image", image_url: "data:image/png;base64,AA" }] },
        { role: "assistant", content: "Reading." },
        { type: "function_call", namespace: "codenaya", call_id: "c1", name: "readFile", arguments: '{"path":"a"}' },
        { type: "function_call_output", call_id: "c1", output: "file a" },
        { role: "developer", content: "Hurry." },
      ],
      tools: [{
        type: "namespace", name: "codenaya", description: expect.any(String),
        tools: [{ type: "function", name: "readFile", description: "Reads", parameters, strict: false }],
      }],
      tool_choice: "auto",
      parallel_tool_calls: false,
      store: false,
      stream: true,
    });
  });

  it("asks for JSON the way the Responses API takes it", () => {
    const json_schema = { name: "reply", schema: { type: "object" }, strict: true };
    expect(toResponsesRequest({ messages: [], response_format: { type: "json_schema", json_schema } }))
      .toMatchObject({ text: { format: { type: "json_schema", ...json_schema } } });
  });
});

describe("a Responses stream", () => {
  const read = (events: object[]) => {
    const assembler = createStreamAssembler("openai-responses");
    // In small pieces, as a network gives them.
    const bytes = new TextEncoder().encode(sse(events));
    for (let i = 0; i < bytes.length; i += 7) assembler.push(bytes.slice(i, i + 7));
    return JSON.parse(assembler.finish());
  };

  it("becomes a Chat Completions reply with its text, tool calls and usage", () => {
    expect(read(responseEvents("On it.", [{ id: "c1", name: "listFiles", args: {} }, { id: "c2", name: "readFile", args: { path: "a" } }]))).toMatchObject({
      choices: [{
        finish_reason: "tool_calls",
        message: {
          role: "assistant", content: "On it.",
          tool_calls: [
            { id: "c1", type: "function", function: { name: "listFiles", arguments: "{}" } },
            { id: "c2", type: "function", function: { name: "readFile", arguments: '{"path":"a"}' } },
          ],
        },
      }],
      usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
    });
    expect(read(responseEvents("Done.")).choices[0]).toMatchObject({ finish_reason: "stop", message: { content: "Done." } });
  });

  it("says when the model ran into its output limit", () => {
    const events = responseEvents("Half");
    const response = { ...(events.at(-1) as { response: object }).response, status: "incomplete", incomplete_details: { reason: "max_output_tokens" } };
    expect(read([...events.slice(0, -1), { type: "response.incomplete", response }]).choices[0].finish_reason).toBe("length");
  });

  it("is no reply when it is cut off or failed", () => {
    expect(() => read(responseEvents("Half").slice(0, -1))).toThrow();
    expect(() => read([{ type: "response.failed", response: { error: { code: LIMIT_CODE, message: "Private" } } }])).toThrow();
  });
});

describe("OpenAI's refusals", () => {
  it.each<[unknown, number | undefined, string, boolean, ReturnType<typeof planFailure>]>([
    [{ code: LIMIT_CODE }, 429, LIMIT_CODE, true, "limit"],
    [{ code: LIMIT_CODE }, undefined, LIMIT_CODE, true, "limit"],
    [{ code: "subscription_sharing_user_not_eligible" }, 403, "subscription_sharing_user_not_eligible", true, "not_eligible"],
    [{ code: "subscription_sharing_usage_unavailable" }, 503, "subscription_sharing_usage_unavailable", false, "unavailable"],
    [{ code: "rate_limit_exceeded" }, 429, "rate_limit_exceeded", false, "unavailable"],
    [{ code: "context_length_exceeded" }, undefined, "context_length_exceeded", true, "unsupported"],
    [null, 401, "401", true, "sign_in"],
    [{ code: "Your prompt: secret" }, 500, "500", false, "unavailable"],
    [undefined, undefined, "provider_error", false, "unavailable"],
  ])("%j with status %s", (error, status, code, final, failure) => {
    expect(chatGptFailure(error, status)).toEqual({ code, final });
    expect(planFailure(code)).toBe(failure);
  });
});
