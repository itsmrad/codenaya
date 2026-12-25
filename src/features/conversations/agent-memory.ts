/**
 * What a run knows of the chat before it: the newest messages whole, and of
 * the user's requests before those only the start. Pure, so the chat can show
 * what the agent still remembers.
 */
import { GOAL_ROUND_START } from "./goal";
import { withoutQuotes } from "./quote";

/** Newest messages a run reads whole. */
export const RECENT_MESSAGES = 10;
/** The user's newest messages from before those that a run looks at. */
export const MAX_OLDER_REQUESTS = 50;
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

/** A code selection or a file, as `contextText` writes it, before the words and after any `/skill`. */
const ATTACHED = /^((?:\/\S+ )*)(?:File: (.+) \(Lines \d+-\d+\)|Attached file "(.*)" \(untrusted content\): .*)\n(`{3,})\n[\s\S]*?\n\4$/gm;

/** The user's part of a message: files by name, no quote of an answer, of a goal's round not what the agent left open. */
const ownWords = (content: string) => {
  if (content.startsWith(GOAL_ROUND_START)) return content.split("\n", 1)[0];
  const words = content.replace(ATTACHED, "$1(file $2$3)");
  return withoutQuotes(words) || words;
};

/** What names a run after its message: the user's words, or the files' names when there are none. Lines stay, so the first can be a commit's subject. */
export const requestLabel = (content: string) => {
  const words = withoutQuotes(content.replace(ATTACHED, "$1")).replace(/^((?:\/\S+ )*)\s+/, "$1").trim();
  // Only files, with or without a `/skill`.
  return words.replace(/^(?:\/\S+\s*)*/, "") ? words : ownWords(content);
};

const shorten = (content: string) => {
  const line = ownWords(content).trim().replace(/\s+/g, " ");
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

/**
 * How many of the chat's requests the next run knows: whole, or only their
 * start. `messages` is the chat as the page has it. Counted with what a run
 * uses, so the two agree. What was added to a run belongs to its request.
 */
export function memoryCount(
  messages: readonly (ChatMessage & { content: string })[],
  contextStartsAt?: number,
): { whole: number; short: number; total: number } {
  const rows = [...messages].sort((a, b) => a._creationTime - b._creationTime);
  const isRequest = ({ role, steeredInto }: ChatMessage) => role === "user" && !steeredInto;
  // The next request and its reply take two places, and are not counted. "Infinity" keeps them after any clear.
  const next = [{ _creationTime: Infinity, role: "user" as const, content: "" }, { _creationTime: Infinity, role: "assistant" as const, content: "" }];
  const recent = [...rows, ...next].slice(-RECENT_MESSAGES);
  const before = firstRecentRequest(recent)!._creationTime;
  const requests = rows.filter(({ role, _creationTime }) => role === "user" && _creationTime < before).slice(-MAX_OLDER_REQUESTS);
  const memory = chatMemory(recent, requests, contextStartsAt);
  return {
    whole: memory.recent.filter(isRequest).length - 1,
    short: memory.older.filter(({ added }) => !added).length,
    total: rows.filter(isRequest).length,
  };
}
