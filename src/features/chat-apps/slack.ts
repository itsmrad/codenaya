import { sanitizeAgentText } from "../conversations/agent-steps";
import { detectCredential } from "../integrations/credential-guard";

/**
 * What goes to Slack. Pure and with relative imports only, because Convex posts
 * the answer of a run and the route posts why one didn't start.
 */

const MAX_ANSWER = 2_500;
/** Longest reply that is cleaned: unclosed markup takes the cleaner quadratic time. */
const MAX_CLEANED = 32_000;
const POST_TIMEOUT_MS = 5_000;
const POST_ATTEMPTS = 2;

/** Slack's three control characters. Escaped, text can't mention anyone or hide a link. */
export const escapeSlack = (text: string) =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** What was typed: Slack escapes the same three in what it sends. */
export const unescapeSlack = (text: string) =>
  text.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");

export const slackLink = (url: string, label: string) => `<${url}|${label}>`;

/** Whether `value` is where Slack takes answers. Nothing is ever posted anywhere else: the slash ends the host. */
export const isSlackResponseUrl = (value: string) => value.startsWith("https://hooks.slack.com/");

/** A message only the person who typed the command sees. */
export const slackReply = (text: string) => ({ response_type: "ephemeral", text });

/** What Slack shows when a run ended, whatever it wrote. */
export const answerText = (outcome: "ok" | "error" | "cancelled", content: string, projectUrl: string) => {
  const link = slackLink(projectUrl, "Open it in Codenaya");
  if (outcome === "cancelled") return `The run was stopped. ${link}`;
  const answer = sanitizeAgentText(content.slice(0, MAX_CLEANED));
  const shown = detectCredential(answer).detected
    ? "The answer has something in it that looks like a key or password, so it is only shown in Codenaya."
    : escapeSlack(answer.length > MAX_ANSWER ? `${answer.slice(0, MAX_ANSWER)}…` : answer);
  const lead = outcome === "error" ? "The run ended with a problem." : shown ? "" : "Done.";
  return [lead, shown, link].filter(Boolean).join("\n\n");
};

/**
 * Posts to a command's response URL, and says whether Slack took it. The URL
 * lets anyone answer in the person's Slack for 30 minutes, so it is never logged.
 */
export async function postToSlack(responseUrl: string, text: string): Promise<boolean> {
  if (!isSlackResponseUrl(responseUrl)) return false;
  for (let attempt = 1; attempt <= POST_ATTEMPTS; attempt += 1) {
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), POST_TIMEOUT_MS);
    try {
      const response = await fetch(responseUrl, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(slackReply(text)),
        redirect: "manual",
        signal: abort.signal,
      });
      if (response.ok) return true;
      // Refused, or a redirect: asking again changes nothing.
      if (response.status < 500) return false;
    } catch {
      // No answer in time or no connection: try again. The error can name the URL.
    } finally {
      clearTimeout(timer);
    }
  }
  return false;
}
