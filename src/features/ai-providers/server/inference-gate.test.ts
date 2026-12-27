import type { Middleware } from "inngest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ requireRunAllowed: vi.fn(), startModelCall: vi.fn() }));

vi.mock("@/lib/convex-client", () => ({ convex: { mutation: mocks.startModelCall } }));
vi.mock("./resolve-run-model", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./resolve-run-model")>()),
  requireRunAllowed: mocks.requireRunAllowed,
}));

import {
  APPROVAL_FRESH_MS,
  AccessUnconfirmedError,
  InferenceGateMiddleware,
  InferenceRefusedError,
  createInferenceGate,
} from "./inference-gate";
import { beforeInference } from "./active-gate";
import { ModelChoiceError, ProviderKeyError } from "./resolve-run-model";

const ACCOUNT = { internalKey: "ik", projectId: "p1" as never, source: "platform" as const };
const RUN = { ...ACCOUNT, messageId: "m1" as never };
const middleware = new InferenceGateMiddleware({ client: {} as never });
const start = (stepType: Middleware.StepType = "ai.infer", memoized = false) =>
  middleware.transformStepInput({ stepInfo: { stepType, memoized } } as Middleware.TransformStepInputArgs);

beforeEach(() => {
  vi.resetAllMocks();
  mocks.startModelCall.mockResolvedValue({ running: true });
  vi.useFakeTimers();
});
afterEach(() => vi.useRealTimers());

describe("inference gate", () => {
  it("lets memoized inferences and other steps through unchecked, and refuses an ungated inference", async () => {
    await start("ai.infer", true);
    await start("run");
    await expect(start()).rejects.toThrow("outside the run's inference gate");
    expect(mocks.requireRunAllowed).not.toHaveBeenCalled();
  });

  it("counts the steps made inside the run, replayed ones too", async () => {
    const gate = createInferenceGate(RUN);
    await start("run");
    await gate.run(async () => {
      await start("ai.infer", true);
      await start("run", true);
      await start("sleep");
    });
    expect(gate.steps()).toBe(3);
  });

  it("shares one approval for 30 seconds, then asks again", async () => {
    const gate = createInferenceGate(RUN);
    await gate.run(() => Promise.all([start(), start()]));
    vi.advanceTimersByTime(APPROVAL_FRESH_MS - 1);
    await gate.run(start);
    expect(mocks.requireRunAllowed.mock.calls).toEqual([[ACCOUNT]]);

    mocks.requireRunAllowed.mockRejectedValue(new ModelChoiceError("On hold.", 402));
    vi.advanceTimersByTime(1);
    await expect(gate.run(start)).rejects.toThrow(new InferenceRefusedError("On hold."));
    expect(gate.refusal()).toBe("On hold.");
    expect(gate.signal.aborted).toBe(true);
  });

  it("prepares each request that is made once it is allowed, never a memoized one, and stops on a refused key", async () => {
    const gate = createInferenceGate({ ...RUN, lastTry: true });
    const prepare = vi.fn(async () => {});
    await gate.run(async () => {
      beforeInference(prepare);
      await start("ai.infer", true);
      await start();
      expect(prepare).not.toHaveBeenCalled();
      beforeInference(prepare);
      await start();
    });
    expect(prepare.mock.calls).toEqual([[{ messageId: "m1", lastTry: true }]]);

    prepare.mockRejectedValue(new ProviderKeyError("Your ChatGPT sign-in has ended."));
    await expect(gate.run(async () => {
      beforeInference(prepare);
      await start();
    })).rejects.toBeInstanceOf(InferenceRefusedError);
    expect(gate.refusal()).toBe("Your ChatGPT sign-in has ended.");
  });

  it("reads the reply before every inference, also inside a fresh approval, and refuses once it ended", async () => {
    const gate = createInferenceGate(RUN);
    await gate.run(start);
    await gate.run(() => start("ai.infer", true));
    expect(mocks.startModelCall).toHaveBeenCalledOnce();
    expect(gate.replyEnded()).toBe(false);

    mocks.startModelCall.mockResolvedValue({ running: false });
    await expect(gate.run(start)).rejects.toBeInstanceOf(InferenceRefusedError);
    expect(gate.replyEnded()).toBe(true);
    expect(gate.signal.aborted).toBe(true);
    expect(mocks.requireRunAllowed).toHaveBeenCalledOnce();
  });

  const call = {
    source: "platform" as const, inputTokens: 1, cacheReadTokens: 0, inputUsd: 0.1, outputUsdPerMTok: 1,
    before: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, costUsd: 0 },
  };

  it("stores the price of the inference about to be made", async () => {
    await createInferenceGate({ ...RUN, agentTaskId: "t1" as never }).run(start, () => call);
    expect(mocks.startModelCall).toHaveBeenCalledWith(expect.anything(), { internalKey: "ik", messageId: "m1", agentTaskId: "t1", call });
  });

  it("stores nothing for an inference that is refused or can't be confirmed", async () => {
    mocks.requireRunAllowed.mockRejectedValueOnce(new ModelChoiceError("On hold.", 402));
    await expect(createInferenceGate(RUN).run(start, () => call)).rejects.toThrow("On hold.");
    await expect(createInferenceGate({ ...RUN, refusalOf: async () => "Stopped." }).run(start, () => call)).rejects.toThrow("Stopped.");
    // They only ask whether the reply still runs.
    expect(mocks.startModelCall.mock.calls.map(([, args]) => args.call)).toEqual([undefined, undefined]);

    mocks.requireRunAllowed.mockRejectedValue(new Error("Convex down"));
    const failed = Promise.allSettled([createInferenceGate(RUN).run(start, () => call)]);
    await vi.runAllTimersAsync();
    expect(await failed).toMatchObject([{ reason: expect.any(AccessUnconfirmedError) }]);
    expect(mocks.startModelCall).toHaveBeenCalledTimes(2);
  });

  it("asks a run's own check only once the account may run", async () => {
    const refusalOf = vi.fn(async (): Promise<string | null> => null);
    mocks.requireRunAllowed.mockRejectedValueOnce(new ModelChoiceError("On hold.", 402));
    await expect(createInferenceGate({ ...RUN, refusalOf }).run(start)).rejects.toThrow("On hold.");
    expect(refusalOf).not.toHaveBeenCalled();

    const gate = createInferenceGate({ ...RUN, refusalOf });
    await gate.run(start);
    refusalOf.mockResolvedValue("Stopped.");
    await expect(gate.run(start)).rejects.toThrow(new InferenceRefusedError("Stopped."));
    expect(refusalOf).toHaveBeenCalledTimes(2);
  });

  it("decides nothing when the reply can't be read", async () => {
    const gate = createInferenceGate(RUN);
    mocks.startModelCall.mockRejectedValue(new Error("Convex down"));
    const failed = Promise.allSettled([gate.run(start)]);
    await vi.runAllTimersAsync();
    expect(await failed).toMatchObject([{ status: "rejected", reason: expect.any(AccessUnconfirmedError) }]);
    expect(gate.replyEnded()).toBe(false);
    expect(gate.signal.aborted).toBe(false);
  });

  it("waits out a brief failed read", async () => {
    const gate = createInferenceGate(RUN);
    mocks.requireRunAllowed.mockRejectedValueOnce(new Error("Convex down")).mockRejectedValueOnce(new Error("Convex down"));
    const started = gate.run(start);
    await vi.runAllTimersAsync();
    await started;
    expect(mocks.requireRunAllowed).toHaveBeenCalledTimes(3);
  });

  it("refuses nothing when reads keep failing, and reads again for the next inference", async () => {
    const gate = createInferenceGate(RUN);
    mocks.requireRunAllowed.mockRejectedValue(new Error("Convex down"));
    const failed = Promise.allSettled([gate.run(start), gate.run(start)]);
    await vi.runAllTimersAsync();
    for (const result of await failed) {
      expect(result).toMatchObject({ status: "rejected", reason: expect.any(AccessUnconfirmedError) });
    }
    expect(mocks.requireRunAllowed).toHaveBeenCalledTimes(3);
    expect(gate.refusal()).toBeUndefined();
    expect(gate.signal.aborted).toBe(false);

    mocks.requireRunAllowed.mockResolvedValue(undefined);
    await gate.run(start);
    expect(mocks.requireRunAllowed).toHaveBeenCalledTimes(4);
  });

  it("never asks again after a refusal", async () => {
    const gate = createInferenceGate(RUN);
    mocks.requireRunAllowed.mockRejectedValueOnce(new ModelChoiceError("On hold.", 402));
    await expect(gate.run(start)).rejects.toBeInstanceOf(InferenceRefusedError);
    await expect(gate.run(start)).rejects.toBeInstanceOf(InferenceRefusedError);
    expect(mocks.requireRunAllowed).toHaveBeenCalledOnce();
  });
});
