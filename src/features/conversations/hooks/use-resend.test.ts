import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/features/ai-providers/hooks/use-ai-providers", () => ({
  useAiProviderKeys: () => [],
  usePlatformModelsOrCatalog: () => ({ models: [{ id: "auto" }, { id: "opus" }] }),
}));

import type { ChatMessage } from "./use-conversations";
import { useResend } from "./use-resend";

const prompt = { _id: "u1", role: "user", content: "Build it", images: ["i1"], elements: [{ tag: "a" }] } as unknown as ChatMessage;
const replyOf = (extra: object) => ({ _id: "a1", role: "assistant", content: "", ...extra }) as unknown as ChatMessage;
const resendPrompt = vi.fn();
const continueRun = (reply: ChatMessage, modelId: string) =>
  useResend({ messages: [prompt, reply], agentModel: { modelId }, resendPrompt, onModelChange: vi.fn() }).onContinue(reply);

describe("onContinue", () => {
  beforeEach(() => resendPrompt.mockReset().mockResolvedValue(true));

  it("sends the pictures and elements of the request along, on the model Auto had picked", async () => {
    expect(await continueRun(replyOf({ runModel: { modelId: "opus", label: "Opus" } }), "auto")).toBe(true);
    expect(resendPrompt).toHaveBeenCalledWith({ ...prompt, content: "Continue where you stopped." }, undefined, { modelId: "opus" });
  });

  it.each([
    { name: "the user picked a model", modelId: "sonnet", runModel: { modelId: "opus" } },
    { name: "Auto's model is gone", modelId: "auto", runModel: { modelId: "old" } },
    { name: "it ran on the user's key", modelId: "auto", runModel: { modelId: "opus", keyId: "k1" } },
  ])("leaves the model to the picker when $name", async ({ modelId, runModel }) => {
    await continueRun(replyOf({ runModel }), modelId);
    expect(resendPrompt.mock.calls[0][2]).toBeUndefined();
  });

  it("goes on with a swarm as a normal build, and with a plan as a plan", async () => {
    await continueRun(replyOf({ mode: "swarm" }), "opus");
    await continueRun(replyOf({ mode: "plan" }), "opus");
    expect(resendPrompt.mock.calls.map(([, mode]) => mode)).toEqual([undefined, "plan"]);
  });
});
