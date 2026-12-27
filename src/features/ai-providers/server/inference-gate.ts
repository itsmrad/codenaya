import { Middleware, NonRetriableError } from "inngest";

import type { OpenModelCall } from "@/features/billing/credits";
import { convex } from "@/lib/convex-client";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { type Prepare, activeGate } from "./active-gate";
import { AI_NOT_CONFIGURED_MESSAGE } from "./platform-model";
import { ModelChoiceError, ProviderKeyError, requireRunAllowed } from "./resolve-run-model";

/**
 * Stops an admitted run right before its next new inference once the account may no longer run
 * (`requireRunAllowed`) or the run's reply has ended (stopped, swept or failed). A memoized
 * inference replays without a check, so its usage still gets recorded; requests already sent are
 * not cancelled.
 */

/**
 * How long one approval of the account is reused; the reply is read every time. In memory only: a
 * step would keep it past a hold.
 */
export const APPROVAL_FRESH_MS = 30_000;

/** Waits between reads of the account's access when one fails; a longer outage is Inngest's to retry. */
const READ_RETRY_DELAYS_MS = [100, 400];

/** The run may make no more inferences. It ends with the message as its reply, unless `replyEnded`. */
export class InferenceRefusedError extends Error {}

/** Access or the reply couldn't be read, so nothing was sent or decided. Let it fail the function, so Inngest retries. */
export class AccessUnconfirmedError extends Error {}

async function confirmed<T>(read: () => Promise<T>) {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await read();
    } catch (error) {
      if (error instanceof ModelChoiceError || error instanceof ProviderKeyError) {
        throw new InferenceRefusedError(error.message, { cause: error });
      }
      const delay = READ_RETRY_DELAYS_MS[attempt];
      if (delay === undefined) throw new AccessUnconfirmedError("Could not confirm the run may go on", { cause: error });
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }
}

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
    const gate = activeGate.getStore();
    gate?.onStep();
    // This request's own, set while its step was made.
    const prepare = gate?.prepare;
    if (gate) gate.prepare = undefined;
    if (args.stepInfo.stepType === "ai.infer" && !args.stepInfo.memoized) {
      if (!gate) throw new NonRetriableError("Inference started outside the run's inference gate");
      await gate.check(prepare);
    }
    return args;
  }
}

/** One gate for all of a run's agents: a refusal also stops its summary and repairs. The title has its own. */
export function createInferenceGate({ messageId, agentTaskId, part, refusalOf, keyRefused, lastTry = false, ...args }: Parameters<typeof requireRunAllowed>[0] & {
  /** The assistant message the run answers in; a swarm worker's is its parent's. */
  messageId: Id<"messages">;
  /** The swarm worker's own task. */
  agentTaskId?: Id<"agentTasks">;
  /** The title's own gate: a completed reply doesn't refuse it, only a stopped one. */
  part?: "title";
  /** One more reason the run may have to end, asked right before every inference (a bot's run). */
  refusalOf?: () => Promise<string | null>;
  /** Given on a retry: whether the provider refuses the platform's key, asked once. Inngest would go on trying for minutes. */
  keyRefused?: () => Promise<boolean>;
  /** Inngest makes no further try of the function's requests. */
  lastTry?: boolean;
}) {
  const stop = new AbortController();
  let ended = false;
  let steps = 0;
  let refused: Promise<boolean> | undefined;
  let approval: { at: number; check: Promise<unknown> } | undefined;
  const check = async (call?: OpenModelCall, prepare?: Prepare) => {
    if (stop.signal.aborted) throw new InferenceRefusedError(String(stop.signal.reason));
    if (!approval || Date.now() - approval.at >= APPROVAL_FRESH_MS) {
      approval = { at: Date.now(), check: confirmed(() => requireRunAllowed(args)) };
    }
    const current = approval;
    try {
      await current.check;
    } catch (error) {
      if (!(error instanceof InferenceRefusedError)) {
        // Never reused: the next inference reads again.
        if (approval === current) approval = undefined;
        throw error;
      }
      stop.abort(error.message);
    }
    if (refusalOf && !stop.signal.aborted) {
      const reason = await confirmed(refusalOf);
      if (reason) stop.abort(reason);
    }
    if (keyRefused && !stop.signal.aborted && (await (refused ??= keyRefused()))) stop.abort(AI_NOT_CONFIGURED_MESSAGE);
    if (prepare && !stop.signal.aborted) {
      try {
        await confirmed(() => prepare({ messageId, lastTry }));
      } catch (error) {
        if (!(error instanceof InferenceRefusedError)) throw error;
        stop.abort(error.message);
      }
    }
    // Last, so a stored call is one that is made. A refused one still asks whether the reply runs.
    const { running } = await confirmed(() => convex.mutation(api.credits.startModelCall, {
      internalKey: args.internalKey, messageId, agentTaskId, part, call: stop.signal.aborted ? undefined : call,
    }));
    if (!running) {
      ended = true;
      stop.abort("The reply has already ended.");
    }
    if (stop.signal.aborted) throw new InferenceRefusedError(String(stop.signal.reason));
  };
  return {
    signal: stop.signal,
    /** Why the run was stopped, for its reply. */
    refusal: () => (stop.signal.aborted ? String(stop.signal.reason) : undefined),
    /** The reply ended without this run: nothing more may be written to it. */
    replyEnded: () => ended,
    /**
     * Inngest steps made inside `run`, replayed ones included: the same count at the same place on
     * every replay. A step that a replay doesn't make again must be added with `addSteps`.
     */
    steps: () => steps,
    addSteps: (count: number) => { steps += count; },
    /** `callOf` prices the inference about to be made, so a Stop during it can be charged. */
    run: <T>(fn: () => Promise<T>, callOf?: () => OpenModelCall | undefined) =>
      activeGate.run({ check: (prepare) => check(callOf?.(), prepare), onStep: () => { steps += 1; } }, fn),
  };
}
