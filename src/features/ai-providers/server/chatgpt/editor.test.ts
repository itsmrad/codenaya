/** Editor requests on a ChatGPT plan: the real AI SDK against a fake OpenAI. */
import { generateText } from "ai";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ access: vi.fn() }));
vi.mock("./access", async (original) => ({ ...await original<object>(), chatGptAccess: mocks.access }));
vi.mock("@/lib/convex-client", () => ({ convex: {} }));

import { ProviderKeyError } from "../provider-key-error";
import { LIMIT_CODE } from "./failures";
import { createFakeOpenAi, responseEvents } from "./fake-openai.mock";
import { ChatGptSignedOutError } from "./oauth";
import { chatGptEditorModel } from "./plan-model";

let openai: Awaited<ReturnType<typeof createFakeOpenAi>>;
const ask = () => generateText({
  model: chatGptEditorModel({ internalKey: "ik", userId: "user_1", model: "model-a" }), prompt: "Finish this line", temperature: 0, maxRetries: 0,
});

beforeEach(async () => {
  openai = await createFakeOpenAi();
  openai.live.access.add("new-token");
  vi.stubGlobal("fetch", openai.fetch);
  mocks.access.mockReset().mockResolvedValue({ accessToken: "new-token", apiUrl: "https://api.openai.com/v1", secretRef: "s1" });
});

describe("an editor request on a ChatGPT plan", () => {
  it("reads the stream to its end", async () => {
    openai.replies = [{ events: responseEvents("const a = 1;") }];
    const { text, usage } = await ask();
    expect(text).toBe("const a = 1;");
    expect(usage).toMatchObject({ inputTokens: 10, outputTokens: 5 });
    const [call] = openai.calls;
    expect(call.url).toBe("https://api.openai.com/v1/responses");
    expect(JSON.parse(call.body)).toMatchObject({ model: "model-a", store: false, stream: true });
    expect(JSON.parse(call.body)).not.toHaveProperty("temperature");
  });

  it("asks for a newer token once when OpenAI turns one down", async () => {
    mocks.access.mockResolvedValueOnce({ accessToken: "old", apiUrl: "https://api.openai.com/v1", secretRef: "s0" });
    openai.replies = [{ events: responseEvents("ok") }];
    expect((await ask()).text).toBe("ok");
    expect(mocks.access.mock.calls.map(([{ refused }]) => refused)).toEqual([undefined, "s0"]);
  });

  it.each<[string, () => void, string]>([
    ["the plan is used up", () => { openai.replies = [{ status: 429, body: { error: { code: LIMIT_CODE, message: "x" } } }]; }, "reached a usage limit"],
    ["it is used up halfway", () => { openai.replies = [{ events: [{ type: "response.failed", response: { error: { code: LIMIT_CODE } } }] }]; }, "reached a usage limit"],
    ["the stream is cut", () => { openai.replies = [{ events: responseEvents("half").slice(0, -1) }]; }, "didn't finish"],
    ["the sign-in has ended", () => { mocks.access.mockRejectedValue(new ChatGptSignedOutError("over")); }, "Reconnect it in Settings"],
  ])("tells the user when %s", async (_, given, message) => {
    given();
    const error = await ask().catch((thrown: unknown) => thrown);
    expect(error).toBeInstanceOf(ProviderKeyError);
    expect((error as Error).message).toContain(message);
  });
});
