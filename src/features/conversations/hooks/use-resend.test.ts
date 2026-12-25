import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/features/ai-providers/hooks/use-ai-providers", () => ({
  useAiProviderKeys: () => [],
  usePlatformModelsOrCatalog: () => ({
    defaultModelId: "opus",
    models: [{ id: "auto" }, { id: "anthropic/claude-opus-5.6" }, { id: "opus", pricing: { mode: "blended", usdPerMTok: 4 } }, { id: "luna", pricing: { mode: "blended", usdPerMTok: 1 } }],
  }),
}));
const account = vi.hoisted(() => ({ usage: undefined as object | undefined }));
vi.mock("@/features/billing/hooks/use-credit-usage", () => ({ useCreditUsage: () => account.usage }));

import type { Id } from "../../../../convex/_generated/dataModel";
import type { AgentModelChoice } from "../agent-models";
import type { ChatMessage } from "./use-conversations";
import { useResend } from "./use-resend";

const prompt = { _id: "u1", role: "user", content: "Build it", images: ["i1"], elements: [{ tag: "a" }] } as unknown as ChatMessage;
const replyOf = (extra: object) => ({ _id: "a1", role: "assistant", content: "", ...extra }) as unknown as ChatMessage;
const resendPrompt = vi.fn();
/** Its own hooks are mocked above, so it runs outside a component. */
const resendFor = useResend;
const resendOn = (reply: ChatMessage, agentModel: AgentModelChoice) =>
  resendFor({ messages: [prompt, reply], agentModel, resendPrompt, onModelChange: vi.fn() });
const continueRun = (reply: ChatMessage, modelId: string) => resendOn(reply, { modelId }).onContinue(reply);

beforeEach(() => {
  account.usage = undefined;
});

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

  it("lets Auto pick a cheaper model when too little is left for the one before", async () => {
    account.usage = { left: 6, blocked: false };
    await continueRun(replyOf({ runModel: { modelId: "opus" } }), "auto");
    expect(resendPrompt.mock.calls[0][2]).toBeUndefined();
  });
});

describe("onRetry", () => {
  it("sends the request itself, not a Continue after it, once the agent's memory was cleared", async () => {
    resendPrompt.mockReset().mockResolvedValue(true);
    const goOn = { ...prompt, _id: "u2", content: "Continue where you stopped." } as ChatMessage;
    const second = replyOf({ _id: "a2" });
    const { onRetry } = resendFor({
      messages: [prompt, replyOf({}), goOn, second], agentModel: { modelId: "opus" }, resendPrompt, onModelChange: vi.fn(),
    });
    await onRetry(second);
    await onRetry(second, true);
    expect(resendPrompt.mock.calls.map(([sent]) => sent.content)).toEqual(["Continue where you stopped.", "Build it"]);
  });
});

describe("stuckRetry", () => {
  it("sends the request itself, not a Continue after it, once the agent's memory was cleared", () => {
    resendPrompt.mockReset().mockResolvedValue(true);
    const goOn = { ...prompt, _id: "u2", content: "Continue where you stopped." } as ChatMessage;
    const stuck = replyOf({ _id: "a2", stuck: {}, runModel: { modelId: "anthropic/claude-sonnet-5.6" } });
    const { stuckRetry } = resendFor({
      messages: [prompt, replyOf({}), goOn, stuck], agentModel: { modelId: "opus" }, resendPrompt, onModelChange: vi.fn(),
    });
    stuckRetry(stuck, false)!.onRetry();
    stuckRetry(stuck, true)!.onRetry();
    expect(resendPrompt.mock.calls.map(([sent]) => sent.content)).toEqual(["Continue where you stopped.", "Build it"]);
  });
});

describe("creditsFor", () => {
  const reply = replyOf({ ending: "credits" });
  const back = (left: number, modelId = "luna", of = reply) => {
    account.usage = { left, blocked: false, period: "today", dayResetsAt: 1, monthResetsAt: 2 };
    return resendOn(of, { modelId }).creditsFor(of).back;
  };

  it("goes by what the picked model needs to start", () => {
    expect(back(0)).toBe(false);
    expect(back(6)).toBe(true);
    expect(back(6, "opus")).toBe(false);
    expect(back(20, "opus")).toBe(true);
  });

  it("needs a swarm's credits only to start one, not to go on as a normal build", () => {
    const steps = [{ id: "s1", kind: "tool", tool: "writeFiles", targets: ["a.ts"], status: "done", startedAt: 0 }];
    expect(back(19, "luna", replyOf({ ending: "credits", mode: "swarm" }))).toBe(false);
    expect(back(19, "luna", replyOf({ ending: "credits", mode: "swarm", steps }))).toBe(true);
  });

  it("stays blocked on a hold and while the balance loads, but not on the user's own key", () => {
    expect(resendOn(reply, { modelId: "luna" }).creditsFor(reply)).toEqual({ back: false });
    account.usage = { left: 500, blocked: true };
    expect(resendOn(reply, { modelId: "luna" }).creditsFor(reply)).toEqual({ back: false });
    expect(resendOn(reply, { modelId: "gpt", keyId: "k1" as Id<"aiProviderKeys"> }).creditsFor(reply)).toEqual({ back: true });
  });

  it("says when credits come back by themselves", () => {
    account.usage = { left: 0, blocked: false, period: "this month", dayResetsAt: 1, monthResetsAt: 2 };
    expect(resendOn(reply, { modelId: "luna" }).creditsFor(reply)).toEqual({ back: false, resetsAt: 2 });
  });
});
