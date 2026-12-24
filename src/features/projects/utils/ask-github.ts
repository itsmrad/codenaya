import ky, { HTTPError } from "ky";

import { SERVER_ROUTE_TIMEOUT_MS } from "@/lib/request-timeouts";
import { GITHUB_NOT_LINKED } from "../constants";
import { githubReplyMessage } from "./github-reply";

export type GithubAnswer<T> =
  | { data: T; error?: undefined; notLinked?: undefined }
  | { data?: undefined; error: string; notLinked: boolean };

/** Posts to one of our GitHub routes. Never throws: a failure comes back as text for the user. */
export async function askGithub<T>(
  url: string,
  json: object,
  fallback: string,
  signal?: AbortSignal
): Promise<GithubAnswer<T>> {
  try {
    return { data: await ky.post(url, { json, signal, timeout: SERVER_ROUTE_TIMEOUT_MS }).json<T>() };
  } catch (error) {
    if (!(error instanceof HTTPError)) return { error: fallback, notLinked: false };
    // A proxy or a crash can answer with HTML.
    const body = await error.response.json<{ code?: string }>().catch(() => null);
    return {
      error: githubReplyMessage({
        status: error.response.status,
        body,
        retryAfter: error.response.headers.get("Retry-After"),
        fallback,
      }),
      notLinked: body?.code === GITHUB_NOT_LINKED,
    };
  }
}
