import { AsyncLocalStorage } from "node:async_hooks";
import { Middleware, NonRetriableError } from "inngest";

import { ModelChoiceError, ProviderKeyError, requireRunAllowed } from "./resolve-run-model";

/**
 * Stops an admitted run right before its next new inference once the account may no longer run
 * (`requireRunAllowed`). A memoized inference replays without a check, so finished usage is always
 * recorded; requests already sent are not cancelled.
 */

/** How long one approval is reused. In memory only: a step would keep it past a hold. */
export const APPROVAL_FRESH_MS = 30_000;

export const ACCESS_UNCONFIRMED_MESSAGE =
  "This run stopped because we couldn't confirm your account's access. Please try again.";

export class InferenceRefusedError extends Error {}

/** The check of the run whose code is making the request. */
const activeCheck = new AsyncLocalStorage<() => Promise<void>>();

interface SameOutput extends Middleware.StaticTransform {
  Out: this["In"];
}

/** On every function that runs agents. An inference made outside `gate.run` is refused. */
export class InferenceGateMiddleware extends Middleware.BaseMiddleware {
  readonly id = "inference-gate";
  // Changes no outputs: keeps the client's own step and result types.
  declare stepOutputTransform: SameOutput;
  declare functionOutputTransform: SameOutput;

  async transformStepInput(args: Middleware.TransformStepInputArgs) {
    if (args.stepInfo.stepType === "ai.infer" && !args.stepInfo.memoized) {
      const check = activeCheck.getStore();
      if (!check) throw new NonRetriableError("Inference started outside the run's inference gate");
      await check();
    }
    return args;
  }
}

/** One gate for all of a run's agents: a refusal also stops its summary, title and repairs. */
export function createInferenceGate(args: Parameters<typeof requireRunAllowed>[0]) {
  const stop = new AbortController();
  let approval: { at: number; check: Promise<unknown> } | undefined;
  const check = async () => {
    if (!stop.signal.aborted) {
      if (!approval || Date.now() - approval.at >= APPROVAL_FRESH_MS) {
        approval = { at: Date.now(), check: requireRunAllowed(args) };
      }
      try {
        await approval.check;
      } catch (error) {
        if (error instanceof ModelChoiceError || error instanceof ProviderKeyError) {
          stop.abort(error.message);
        } else {
          // A failed read is no approval either.
          console.error("[inference-gate] could not confirm access", error);
          stop.abort(ACCESS_UNCONFIRMED_MESSAGE);
        }
      }
    }
    if (stop.signal.aborted) throw new InferenceRefusedError(String(stop.signal.reason));
  };
  return {
    signal: stop.signal,
    /** Why the run was stopped, for its reply. */
    refusal: () => (stop.signal.aborted ? String(stop.signal.reason) : undefined),
    run: <T>(fn: () => Promise<T>) => activeCheck.run(check, fn),
  };
}
