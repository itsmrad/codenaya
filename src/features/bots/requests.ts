/** The browser's calls to `/api/bots`. */
import ky, { HTTPError } from "ky";

const FALLBACK = "Something went wrong. Please try again.";
/** The routes run for up to a minute. */
const TIMEOUT = 60_000;

/** The route's own words for a refusal, and its code. */
async function failure(error: unknown) {
  if (!(error instanceof HTTPError)) return { error: FALLBACK, code: undefined };
  const body = await error.response
    .json<{ error?: string; code?: string }>()
    .catch(() => ({ error: undefined, code: undefined }));
  // A crashed or timed-out route can answer with an object here, which a row can't render.
  return { error: typeof body.error === "string" ? body.error : FALLBACK, code: body.code };
}

export const requestError = async (error: unknown) => (await failure(error)).error;

const ALREADY_RAN = "Your earlier press had already started a run, and it has ended. Try again to start a new one.";

const uuid = (): string => crypto.randomUUID();

/**
 * A button that starts a run at `url`. A press has one request id, and it is sent again
 * only while the run may exist unseen: after no answer, or one without a code.
 * Every code means the run is over or none was written. Resolves with what to
 * tell the owner, or null when a run started. `endedRunId` is the last run
 * if it was over at the press, so the route answering with it started nothing.
 */
function createPress(url: string, newId: () => string, options = {}) {
  let requestId: string | undefined;
  return async (endedRunId?: string): Promise<string | null> => {
    requestId ??= newId();
    try {
      const { runId } = await ky
        .post(url, { json: { requestId, ...options }, timeout: TIMEOUT })
        .json<{ runId: string }>();
      requestId = undefined;
      return runId === endedRunId ? ALREADY_RAN : null;
    } catch (error) {
      const { error: reason, code } = await failure(error);
      if (code) requestId = undefined;
      return reason;
    }
  };
}

/** The Run button of one bot, or with `trial` its Try button. */
export const createRunPress = (botId: string, newId = uuid, trial = false) =>
  createPress(`/api/bots/${botId}/run`, newId, trial ? { trial } : {});

/** The Start button of one pipeline. Its runs are pipeline runs. */
export const createPipelinePress = (pipelineId: string, newId = uuid) =>
  createPress(`/api/bots/pipelines/${pipelineId}/run`, newId);

/** Gives the bot a web address, or the one it has a new secret. Resolves with the secret, which no later call returns. */
export const makeHookSecret = async (botId: string, kind: "bearer" | "signature") =>
  (await ky.put(`/api/bots/${botId}/hook`, { json: { kind }, timeout: TIMEOUT }).json<{ secret: string }>()).secret;

export const stopBotRun = (runId: string) =>
  ky.post("/api/bots/stop", { json: { scope: "run", runId }, timeout: TIMEOUT });

/** Also ends a hand-off that waits after its run completed. */
export const stopBotChain = (runId: string) =>
  ky.post("/api/bots/stop", { json: { scope: "chain", runId }, timeout: TIMEOUT });

export const stopAllBotRuns = () => ky.post("/api/bots/stop", { json: { scope: "all" }, timeout: TIMEOUT });

export const deleteBot = (botId: string) => ky.delete(`/api/bots/${botId}`, { timeout: TIMEOUT });

/** Starts the next bot, or with `sendBack` the same one again. `runId` is the run the owner looked at. */
export const decidePipelineStage = (pipelineRunId: string, decision: { runId: string; note: string; sendBack?: true }) =>
  ky.post(`/api/bots/pipelines/runs/${pipelineRunId}/decide`, { json: decision, timeout: TIMEOUT });
