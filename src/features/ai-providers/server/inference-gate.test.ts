import type { Middleware } from "inngest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ requireRunAllowed: vi.fn() }));

vi.mock("@/lib/convex-client", () => ({ convex: {} }));
vi.mock("./resolve-run-model", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./resolve-run-model")>()),
  requireRunAllowed: mocks.requireRunAllowed,
}));

import {
  ACCESS_UNCONFIRMED_MESSAGE,
  APPROVAL_FRESH_MS,
  InferenceGateMiddleware,
  InferenceRefusedError,
  createInferenceGate,
} from "./inference-gate";
import { ModelChoiceError } from "./resolve-run-model";

const RUN = { internalKey: "ik", projectId: "p1" as never, source: "platform" as const };
const middleware = new InferenceGateMiddleware({ client: {} as never });
const start = (stepType: Middleware.StepType = "ai.infer", memoized = false) =>
  middleware.transformStepInput({ stepInfo: { stepType, memoized } } as Middleware.TransformStepInputArgs);

beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers();
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => vi.useRealTimers());

describe("inference gate", () => {
  it("lets memoized inferences and other steps through unchecked, and refuses an ungated inference", async () => {
    await start("ai.infer", true);
    await start("run");
    await expect(start()).rejects.toThrow("outside the run's inference gate");
    expect(mocks.requireRunAllowed).not.toHaveBeenCalled();
  });

  it("shares one approval for 30 seconds, then asks again", async () => {
    const gate = createInferenceGate(RUN);
    await gate.run(() => Promise.all([start(), start()]));
    vi.advanceTimersByTime(APPROVAL_FRESH_MS - 1);
    await gate.run(start);
    expect(mocks.requireRunAllowed.mock.calls).toEqual([[RUN]]);

    mocks.requireRunAllowed.mockRejectedValue(new ModelChoiceError("On hold.", 402));
    vi.advanceTimersByTime(1);
    await expect(gate.run(start)).rejects.toThrow(new InferenceRefusedError("On hold."));
    expect(gate.refusal()).toBe("On hold.");
    expect(gate.signal.aborted).toBe(true);
  });

  it("treats a failed read as a refusal, and stays refused", async () => {
    const gate = createInferenceGate(RUN);
    expect(gate.refusal()).toBeUndefined();
    mocks.requireRunAllowed.mockRejectedValueOnce(new Error("Convex down"));
    await expect(gate.run(start)).rejects.toBeInstanceOf(InferenceRefusedError);
    await expect(gate.run(start)).rejects.toThrow(ACCESS_UNCONFIRMED_MESSAGE);
    expect(mocks.requireRunAllowed).toHaveBeenCalledOnce();
  });
});
