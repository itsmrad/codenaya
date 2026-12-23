import { serializeError, StepError } from "inngest";
import { errors } from "inngest/internals";

/** `error` as the SDK hands it to `onFailure`, thrown directly or inside `step.run`. */
export function asOnFailureReceives(error: unknown, { fromStep = false } = {}) {
  const sent = (value: unknown) => JSON.parse(JSON.stringify(serializeError(value)));
  const thrown = fromStep ? new StepError("step", sent(error)) : error;
  return errors.deserializeError(sent(thrown)) as Error;
}
