import { AsyncLocalStorage } from "node:async_hooks";

/** What a model may do right before Inngest is given its next request: a refusal here is the gate's. */
export type Prepare = (call: {
  /** The assistant message the run answers in. */
  messageId: string;
  /** Inngest makes no further try of this request. */
  lastTry: boolean;
}) => Promise<void>;

/** The gate (`inference-gate.ts`) of the run whose code is making the request. Its own file, so models can reach it. */
export const activeGate = new AsyncLocalStorage<{
  check: (prepare?: Prepare) => Promise<void>;
  onStep: () => void;
  prepare?: Prepare;
}>();

/** For a model's `onCall`: `prepare` runs once the gate allows this inference, and never for a memoized one. */
export const beforeInference = (prepare: Prepare) => {
  const gate = activeGate.getStore();
  if (gate) gate.prepare = prepare;
};
