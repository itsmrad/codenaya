import { CREDENTIAL_TOKEN_PATTERNS, DSN_PASSWORD_PATTERN, LABELED_SECRET_PATTERN, jwtClaims } from "./credential-guard";
import { classifyEnvKey } from "./env-keys";

/** A key found in a message. In memory only: never log, store or send `value` or `source`, except to /api/env-vars. */
export interface PastedSecret {
  /** The environment variable to keep it in. */
  name: string;
  value: string;
  /** What `name` takes the place of: the value, or the whole `NAME=value`. */
  source: string;
}

const NAMES: Record<string, string> = {
  github: "GITHUB_TOKEN",
  "github-pat": "GITHUB_TOKEN",
  stripe: "STRIPE_SECRET_KEY",
  "supabase-pat": "SUPABASE_ACCESS_TOKEN",
  "supabase-secret": "SUPABASE_SECRET_KEY",
  openai: "OPENAI_API_KEY",
  resend: "RESEND_API_KEY",
  "posthog-personal": "POSTHOG_PERSONAL_API_KEY",
  "sentry-token": "SENTRY_AUTH_TOKEN",
  slack: "SLACK_TOKEN",
  google: "GOOGLE_API_KEY",
  jwt: "ACCESS_TOKEN",
  bearer: "ACCESS_TOKEN",
};

const nameFor = (label: string, value: string) => {
  if (value.startsWith("sk-ant-")) return "ANTHROPIC_API_KEY";
  if (value.startsWith("sk-or-")) return "OPENROUTER_API_KEY";
  if (jwtClaims(value)?.role === "service_role") return "SUPABASE_SERVICE_ROLE_KEY";
  return NAMES[label];
};

const databaseName = (url: string) => (/^(?:postgres|mysql|mongodb)/i.test(url) ? "DATABASE_URL" : /^redis/i.test(url) ? "REDIS_URL" : "SERVICE_URL");

/** Up to the end of the run it stands in, so no piece of a longer key stays behind, but not the full stop after it. */
const wholeRun = (text: string, start: number, end: number, run: RegExp) =>
  text.slice(start, end + (run.exec(text.slice(end))?.[0].length ?? 0)).replace(/[.,;:)\]}]+$/, "");

const locate = (text: string): { name: string; value: string; start: number } | null => {
  const first = (pattern: RegExp) => new RegExp(pattern.source, pattern.flags.replace("g", "")).exec(text);

  const url = first(DSN_PASSWORD_PATTERN);
  if (url) {
    const value = wholeRun(text, url.index, url.index + url[0].length, /^[^\s"'`<>]*/);
    return { name: databaseName(value), value, start: url.index };
  }
  for (const { label, pattern } of CREDENTIAL_TOKEN_PATTERNS) {
    const match = first(pattern);
    if (!match) continue;
    const start = match.index + (label === "bearer" ? /^Bearer\s+/i.exec(match[0])![0].length : 0);
    const value = wholeRun(text, start, match.index + match[0].length, /^[\w+/=~.-]*/);
    return { name: nameFor(label, value), value, start };
  }
  const labeled = first(LABELED_SECRET_PATTERN);
  if (labeled) {
    const [lead, label] = /^([^=:]*?)\s*[=:]\s*["']?/.exec(labeled[0])!;
    const start = labeled.index + lead.length;
    const value = wholeRun(text, start, labeled.index + labeled[0].length, /^[\w+/=~.-]*/);
    return { name: label.toUpperCase().replace(/[ -]/g, "_"), value, start };
  }
  return null;
};

/** `NAME=` right before a value, as in an env file. */
const ASSIGNED = /(?<![A-Za-z0-9_])([A-Z][A-Z0-9_]{0,63})\s*=\s*(["']?)$/;
const ENV_LINE = /^\s*(?:export\s+)?[A-Za-z_][A-Za-z0-9_]*\s*=/gm;

/**
 * The first key in a message that can go to the environment variables in one
 * step. Null when the rest of the text may hold another secret that the
 * credential guard doesn't know, which sending would then give away: an AWS key
 * id comes with a second key, and an env file has more lines (the env dialog
 * takes a whole file).
 */
export const findPastedSecret = (text: string): PastedSecret | null => {
  const found = locate(text);
  if (!found || !found.name || (text.match(ENV_LINE)?.length ?? 0) > 1 || /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/.test(text)) return null;
  const { value, start } = found;
  const assigned = ASSIGNED.exec(text.slice(0, start));
  if (!assigned || classifyEnvKey(assigned[1]) === "public") return { name: found.name, value, source: value };
  const [lead, name, quote] = assigned;
  const closed = quote && text.startsWith(quote, start + value.length) ? quote : "";
  return { name, value, source: `${lead}${value}${closed}` };
};

/** `name`, or with the first free number, so a stored key is never replaced. */
export const freeEnvName = (name: string, taken: ReadonlySet<string>) => {
  let free = name;
  for (let count = 2; taken.has(free); count += 1) free = `${name}_${count}`;
  return free;
};

/** The message with the variable's name everywhere the key was. */
export const withoutSecret = (text: string, { source, value }: PastedSecret, name: string) =>
  text.replaceAll(source, () => name).replaceAll(value, () => name);
