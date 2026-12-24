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
  return { error: body.error ?? FALLBACK, code: body.code };
}

export const requestError = async (error: unknown) => (await failure(error)).error;

/** Codes that say the run made for this request id is over, so asking with it again can't start one. */
const RUN_OVER = new Set(["run_ended", "dispatch_failed"]);

/**
 * The Run button of one bot. A press has one request id; pressing again after a
 * refusal or a lost answer sends the same one, so it can't start a second run.
 * Resolves with why it didn't start, or null when it did.
 */
export function createRunPress(botId: string, newId: () => string = () => crypto.randomUUID()) {
  let requestId: string | undefined;
  return async (): Promise<string | null> => {
    requestId ??= newId();
    try {
      await ky.post(`/api/bots/${botId}/run`, { json: { requestId }, timeout: TIMEOUT });
    } catch (error) {
      const { error: reason, code } = await failure(error);
      if (code && RUN_OVER.has(code)) requestId = undefined;
      return reason;
    }
    requestId = undefined;
    return null;
  };
}

export const stopBotRun = (runId: string) =>
  ky.post("/api/bots/stop", { json: { scope: "run", runId }, timeout: TIMEOUT });

export const stopAllBotRuns = () => ky.post("/api/bots/stop", { json: { scope: "all" }, timeout: TIMEOUT });

export const deleteBot = (botId: string) => ky.delete(`/api/bots/${botId}`, { timeout: TIMEOUT });
