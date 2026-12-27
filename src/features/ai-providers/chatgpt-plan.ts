import { appUrl } from "../../lib/app-url";

/** Where a user sees and limits what apps use of their ChatGPT plan. */
export const CHATGPT_USAGE_URL = "https://chatgpt.com/settings/usage";

/** OpenAI sends the user back here after "Continue with ChatGPT" (ADR 0025). */
export const CHATGPT_CALLBACK_PATH = "/api/ai-providers/chatgpt/callback";

/**
 * Where to pass a sign-in's answer on to, or null when it came to the right place. On a local
 * server OpenAI only answers to 127.0.0.1, where someone using the app on localhost isn't signed
 * in. Only ever the configured localhost, so the answer stays on this computer.
 */
export function ownCallbackUrl({ nextUrl: { pathname, search }, headers }: {
  nextUrl: { pathname: string; search: string }; headers: Headers;
}): string | null {
  if (pathname !== CHATGPT_CALLBACK_PATH || !headers.get("host")?.startsWith("127.0.0.1")) return null;
  const site = new URL(appUrl);
  return site.hostname === "localhost" ? `${site.origin}${pathname}${search}` : null;
}
