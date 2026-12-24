/**
 * What a run knows of the chat before it: the newest messages whole, and of
 * the user's requests before those only the start. Pure, so the chat can show
 * what the agent still remembers.
 */

/** Newest messages a run reads whole. */
export const RECENT_MESSAGES = 10;
/** Characters kept of each older request, and of all of them. */
export const MAX_OLDER_REQUEST_CHARS = 300;
export const MAX_OLDER_REQUESTS_CHARS = 6_000;

interface ChatMessage {
  _creationTime: number;
  role: "user" | "assistant";
  /** The reply whose run read this message on the way: it belongs to that reply's request. */
  steeredInto?: string;
}

export interface OlderRequest {
  content: string;
  /** Added while the run of the request before it was going. */
  added?: true;
}

/** The oldest request with its reply still in `recent`: everything the user wrote before it is older. */
export const firstRecentRequest = <T extends Pick<ChatMessage, "role" | "steeredInto">>(recent: readonly T[]) =>
  recent.find(({ role, steeredInto }) => role === "user" && !steeredInto);

const shorten = (content: string) => {
  const line = content.trim().replace(/\s+/g, " ");
  // A cut can split an emoji, and a provider can refuse half of one.
  return line.length <= MAX_OLDER_REQUEST_CHARS ? line : `${line.slice(0, MAX_OLDER_REQUEST_CHARS - 1).toWellFormed()}…`;
};

/**
 * `recent` are the chat's last RECENT_MESSAGES, `requests` the user's own
 * messages, both oldest first. When not all of them fit, the newest are kept:
 * they are what still holds. Nothing from before `contextStartsAt` is used.
 */
export function chatMemory<T extends ChatMessage>(
  recent: readonly T[],
  requests: readonly { _creationTime: number; content: string; steeredInto?: string }[],
  contextStartsAt?: number,
): { recent: T[]; older: OlderRequest[] } {
  const since = <R extends { _creationTime: number }>(rows: readonly R[]) =>
    rows.filter(({ _creationTime }) => contextStartsAt === undefined || _creationTime >= contextStartsAt);
  const fresh = since(recent);
  const before = firstRecentRequest(fresh)?._creationTime ?? 0;
  const older: OlderRequest[] = [];
  let left = MAX_OLDER_REQUESTS_CHARS;
  for (const { _creationTime, content, steeredInto } of since(requests).reverse()) {
    if (_creationTime >= before) continue;
    const text = shorten(content);
    if (!text) continue; // Images alone.
    left -= text.length;
    if (left < 0) break;
    older.unshift({ content: text, ...(steeredInto ? { added: true } : {}) });
  }
  return { recent: fresh, older };
}
