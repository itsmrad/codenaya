/**
 * In-memory rate limiting for API routes.
 *
 * ## Why these routes need it
 *
 * `/api/integrations/connect` and `/api/integrations/oauth/start` both make
 * **outbound network requests** on our behalf before doing anything else — an MCP
 * handshake, or OAuth discovery plus dynamic client registration. That makes them
 * more abusable than an ordinary endpoint:
 *
 * - A loop against `connect` with a custom server URL turns Codenaya into a request
 *   amplifier pointed wherever the caller likes. The SSRF guard restricts *where*,
 *   but not *how often*.
 * - Repeated `oauth/start` calls register a fresh OAuth client with the provider
 *   each time, which is both slow and something a provider may throttle or flag
 *   against our account rather than the user's.
 * - Each attempt writes a row, so an unthrottled loop also consumes the Convex free
 *   tier's storage and function-call budget.
 *
 * ## Honest limitations
 *
 * This is per-instance memory, so it does not coordinate across serverless
 * instances: with N concurrent instances the effective limit is N times the
 * configured one. It is also reset by a cold start.
 *
 * That is a deliberate trade. A correct distributed limiter needs shared state, and
 * the obvious store here is Convex — which would mean adding writes to the exact
 * path we are trying to protect from excess writes. The purpose is to stop runaway
 * loops and accidental retry storms, not to withstand a determined distributed
 * attacker. If that becomes the threat, this should move behind a real gateway
 * limiter rather than grow more clever here.
 */

interface Bucket {
  count: number;
  resetAt: number;
}

/**
 * Keyed by `${scope}:${userId}` — per user, not per IP.
 *
 * Every limited route requires a Clerk session, so a user id is available and is a
 * far better key than an IP: it is not shared by everyone behind a NAT and cannot be
 * rotated by the caller.
 */
const buckets = new Map<string, Bucket>();

/**
 * Bound on distinct keys held.
 *
 * Without it the map grows with every user who ever hits these routes and never
 * shrinks — a slow leak in a long-lived server process.
 */
const MAX_BUCKETS = 10_000;

export interface RateLimitConfig {
  /** Distinguishes independent limits, e.g. "connect" vs "oauth-start". */
  scope: string;
  limit: number;
  windowMs: number;
}

export interface RateLimitResult {
  allowed: boolean;
  /** Requests left in the current window. */
  remaining: number;
  /** Seconds until the window resets. For a `Retry-After` header. */
  retryAfterSeconds: number;
}

/**
 * Drop expired buckets, and if still over the cap, the ones expiring soonest.
 *
 * Evicting soonest-expiring first means the keys discarded are the ones closest to
 * being reset anyway, so eviction gives away the least enforcement.
 */
function evictIfNeeded(now: number): void {
  if (buckets.size < MAX_BUCKETS) return;

  for (const [key, bucket] of buckets) {
    if (bucket.resetAt <= now) buckets.delete(key);
  }

  if (buckets.size < MAX_BUCKETS) return;

  const sorted = [...buckets.entries()].sort(
    (a, b) => a[1].resetAt - b[1].resetAt,
  );
  for (const [key] of sorted.slice(0, Math.ceil(MAX_BUCKETS / 10))) {
    buckets.delete(key);
  }
}

/**
 * Record an attempt and report whether it is allowed.
 *
 * Counts the attempt even when denied, so a caller hammering the endpoint does not
 * keep the window rolling open — it stays closed until the window genuinely elapses.
 */
export function checkRateLimit(
  userId: string,
  config: RateLimitConfig,
): RateLimitResult {
  const now = Date.now();
  const key = `${config.scope}:${userId}`;

  evictIfNeeded(now);

  const existing = buckets.get(key);

  if (!existing || existing.resetAt <= now) {
    buckets.set(key, { count: 1, resetAt: now + config.windowMs });
    return {
      allowed: true,
      remaining: config.limit - 1,
      retryAfterSeconds: Math.ceil(config.windowMs / 1000),
    };
  }

  existing.count += 1;

  const retryAfterSeconds = Math.max(
    1,
    Math.ceil((existing.resetAt - now) / 1000),
  );

  if (existing.count > config.limit) {
    return { allowed: false, remaining: 0, retryAfterSeconds };
  }

  return {
    allowed: true,
    remaining: config.limit - existing.count,
    retryAfterSeconds,
  };
}

/** Reset all state. For tests. */
export function resetRateLimits(): void {
  buckets.clear();
}

/**
 * Creating a connection probes a remote MCP server, so this is the tighter limit.
 * Ten per minute is far above normal use — a person adds a connection every few
 * minutes at most — while stopping a scripted loop.
 */
export const CONNECT_RATE_LIMIT: RateLimitConfig = {
  scope: "integrations-connect",
  limit: 10,
  windowMs: 60_000,
};

/**
 * Starting OAuth performs discovery and dynamic client registration against the
 * provider. Slightly tighter, because each attempt creates a client registration on
 * their side.
 */
export const OAUTH_START_RATE_LIMIT: RateLimitConfig = {
  scope: "integrations-oauth-start",
  limit: 8,
  windowMs: 60_000,
};

/**
 * Storing a secret env var seals it with the KEK and writes a row. Thirty per
 * minute covers someone pasting a whole .env by hand while stopping a loop.
 */
export const ENV_VAR_RATE_LIMIT: RateLimitConfig = {
  scope: "env-vars-secret",
  limit: 30,
  windowMs: 60_000,
};

/**
 * Adding a BYOK provider key calls the provider to test it, then seals and
 * stores it. Five a minute is plenty for someone pasting their keys.
 */
export const AI_PROVIDER_CREATE_RATE_LIMIT: RateLimitConfig = {
  scope: "ai-providers-create",
  limit: 5,
  windowMs: 60_000,
};

/** Re-testing a stored key is one outbound request and no write of key material. */
export const AI_PROVIDER_TEST_RATE_LIMIT: RateLimitConfig = {
  scope: "ai-providers-test",
  limit: 10,
  windowMs: 60_000,
};

/**
 * Enhancing a prompt is one short LLM call billed to us. Ten a minute is far
 * above someone refining an idea by hand while stopping a scripted loop.
 */
export const ENHANCE_PROMPT_RATE_LIMIT: RateLimitConfig = {
  scope: "enhance-prompt",
  limit: 10,
  windowMs: 60_000,
};

/** Drafting a new app's plan (#351): one short LLM call, like Enhance. */
export const BLUEPRINT_RATE_LIMIT: RateLimitConfig = {
  scope: "blueprint",
  limit: 10,
  windowMs: 60_000,
};

/**
 * Each dictation is one transcription billed to us. Twenty a minute is far
 * above someone dictating prompts while stopping a scripted loop.
 */
export const TRANSCRIBE_RATE_LIMIT: RateLimitConfig = {
  scope: "transcribe",
  limit: 20,
  windowMs: 60_000,
};

/**
 * Inline suggestions fire 300ms after typing pauses, so steady typing makes a
 * request every second or so. Two a second sustained is above any human typist
 * while stopping a scripted loop on our (or the user's) key.
 */
export const SUGGESTION_RATE_LIMIT: RateLimitConfig = {
  scope: "editor-suggestion",
  limit: 120,
  windowMs: 60_000,
};

/** A Cmd+K quick edit is one deliberate request; twenty a minute is plenty. */
export const QUICK_EDIT_RATE_LIMIT: RateLimitConfig = {
  scope: "editor-quick-edit",
  limit: 20,
  windowMs: 60_000,
};

/**
 * Previewing a skill import fetches up to three files from GitHub. Ten a
 * minute covers someone trying a few URLs while stopping a scripted loop.
 */
export const SKILL_IMPORT_RATE_LIMIT: RateLimitConfig = {
  scope: "skills-import",
  limit: 10,
  windowMs: 60_000,
};

/**
 * Every chat message starts a full agent run on the platform model (#242).
 * Ten a minute is well above someone chatting while stopping a send loop.
 */
export const AGENT_MESSAGE_RATE_LIMIT: RateLimitConfig = {
  scope: "agent-message",
  limit: 10,
  windowMs: 60_000,
};

/** Each call creates a project and starts an agent run (#242). */
export const CREATE_WITH_PROMPT_RATE_LIMIT: RateLimitConfig = {
  scope: "create-with-prompt",
  limit: 5,
  windowMs: 60_000,
};

/**
 * Each call boots an E2B sandbox that lives up to an hour (#242). Ten a
 * minute leaves room for restarting a broken preview a few times.
 */
export const SANDBOX_CREATE_RATE_LIMIT: RateLimitConfig = {
  scope: "sandbox-create",
  limit: 10,
  windowMs: 60_000,
};

/**
 * A secret scan reads every file and decrypts every secret env var. It runs
 * once per ZIP, export or publish click, so twenty a minute is generous (#300).
 */
export const SECURITY_SCAN_RATE_LIMIT: RateLimitConfig = {
  scope: "security-scan",
  limit: 20,
  windowMs: 60_000,
};

/** Each push reads the whole project and writes to GitHub on the user's token. */
export const GITHUB_PUSH_RATE_LIMIT: RateLimitConfig = {
  scope: "github-push",
  limit: 10,
  windowMs: 60_000,
};

/** Reads the linked repository to write a pull request's starting text. */
export const GITHUB_PR_DRAFT_RATE_LIMIT: RateLimitConfig = {
  scope: "github-pr-draft",
  limit: 10,
  windowMs: 60_000,
};

/** The source control pane asks about once every 30 seconds until the result is final. */
export const GITHUB_CHECKS_RATE_LIMIT: RateLimitConfig = {
  scope: "github-checks",
  limit: 20,
  windowMs: 60_000,
};

/** The task picker asks once when it opens, then once per pause while the user types a search. */
export const GITHUB_ISSUES_RATE_LIMIT: RateLimitConfig = {
  scope: "github-issues",
  limit: 30,
  windowMs: 60_000,
};

/** Each reads the failed checks' logs from GitHub, to write the fix request. */
export const GITHUB_FIX_CHECKS_RATE_LIMIT: RateLimitConfig = {
  scope: "github-fix-checks",
  limit: 5,
  windowMs: 60_000,
};

/** Reading a pull request in the app, and commenting on, approving or merging it. */
export const GITHUB_PULL_REQUEST_RATE_LIMIT: RateLimitConfig = {
  scope: "github-pull-request",
  limit: 30,
  windowMs: 60_000,
};

/** Comparing with GitHub reads the whole tree and downloads each image to hash it. */
export const GITHUB_CHANGES_RATE_LIMIT: RateLimitConfig = {
  scope: "github-changes",
  limit: 15,
  windowMs: 60_000,
};

/** One request to GitHub per page of commits, or per commit opened. */
export const GITHUB_COMMITS_RATE_LIMIT: RateLimitConfig = {
  scope: "github-commits",
  limit: 30,
  windowMs: 60_000,
};

/** Adding a second repository to a project, or pushing its folder back. */
export const GITHUB_FOLDER_RATE_LIMIT: RateLimitConfig = {
  scope: "github-folder",
  limit: 10,
  windowMs: 60_000,
};

/** Each call creates a project and an import job (#242). */
export const GITHUB_IMPORT_RATE_LIMIT: RateLimitConfig = {
  scope: "github-import",
  limit: 5,
  windowMs: 60_000,
};

/** Listing branches for the import picker is a GitHub read, not an import. */
export const GITHUB_BRANCHES_RATE_LIMIT: RateLimitConfig = {
  scope: "github-branches",
  limit: 20,
  windowMs: 60_000,
};

/** Listing the platform provider's models is one outbound request; admin only. */
export const ADMIN_MODELS_FETCH_RATE_LIMIT: RateLimitConfig = {
  scope: "admin-models-fetch",
  limit: 10,
  windowMs: 60_000,
};

/** A model reads a finished run's changes: one long, charged call. */
export const RUN_REPORT_RATE_LIMIT: RateLimitConfig = {
  scope: "run-report",
  limit: 5,
  windowMs: 60_000,
};

/** The Pro waitlist (#250) is open to signed-out visitors, so it is keyed by IP. */
export const WAITLIST_RATE_LIMIT: RateLimitConfig = {
  scope: "waitlist",
  limit: 5,
  windowMs: 10 * 60_000,
};

/** Starting a checkout may create a Dodo customer and session; per user. */
export const BILLING_CHECKOUT_RATE_LIMIT: RateLimitConfig = {
  scope: "billing-checkout",
  limit: 5,
  windowMs: 60_000,
};

/** Connecting an own sandbox account tests its key with one request to the provider; so does a new key. */
export const SANDBOX_CONNECT_RATE_LIMIT: RateLimitConfig = {
  scope: "sandbox-connections-connect",
  limit: 5,
  windowMs: 60_000,
};

/** A new key also stops every sandbox on the account, up to a minute of requests to the provider. */
export const SANDBOX_REPLACE_KEY_RATE_LIMIT: RateLimitConfig = {
  scope: "sandbox-connections-replace-key",
  limit: 5,
  windowMs: 60_000,
};

/** Testing a saved key is one request to the provider. */
export const SANDBOX_TEST_RATE_LIMIT: RateLimitConfig = {
  scope: "sandbox-connections-test",
  limit: 10,
  windowMs: 60_000,
};

/** Each press after a failed build can start another one, which the user's provider bills. */
export const SANDBOX_BUILD_RATE_LIMIT: RateLimitConfig = {
  scope: "sandbox-connections-build",
  limit: 5,
  windowMs: 60 * 60_000,
};

/** Removing stops every sandbox on the account, up to a minute of requests to the provider. */
export const SANDBOX_REMOVE_RATE_LIMIT: RateLimitConfig = {
  scope: "sandbox-connections-remove",
  limit: 10,
  windowMs: 60_000,
};

/** Opening an agent machine wakes or creates a sandbox, on our account by default. */
export const AGENT_MACHINE_OPEN_RATE_LIMIT: RateLimitConfig = {
  scope: "agent-machine-open",
  limit: 10,
  windowMs: 10 * 60_000,
};

/** Everything else on one: its state, closing, signing out and deleting. */
export const AGENT_MACHINE_RATE_LIMIT: RateLimitConfig = {
  scope: "agent-machine",
  limit: 30,
  windowMs: 60_000,
};

/** Connecting a hosting account tests its token with two requests to the host. */
export const HOSTING_CONNECT_RATE_LIMIT: RateLimitConfig = {
  scope: "hosting-connect",
  limit: 5,
  windowMs: 60_000,
};

/** Each publish sends the whole project to the user's hosting account, which builds it. */
export const HOSTING_PUBLISH_RATE_LIMIT: RateLimitConfig = {
  scope: "hosting-publish",
  limit: 5,
  windowMs: 60_000,
};

/** The publish window asks every five seconds while the host builds. */
export const HOSTING_STATUS_RATE_LIMIT: RateLimitConfig = {
  scope: "hosting-status",
  limit: 30,
  windowMs: 60_000,
};

/** A problem report writes a row and may keep a picture; five covers someone reporting in a row. */
export const FEEDBACK_RATE_LIMIT: RateLimitConfig = {
  scope: "feedback",
  limit: 5,
  windowMs: 10 * 60_000,
};

/** Showcase comments: enough for a conversation, too few for a flood. */
export const SHOWCASE_COMMENT_RATE_LIMIT: RateLimitConfig = {
  scope: "showcase-comment",
  limit: 5,
  windowMs: 60_000,
};

/** Events to one bot's web address that carry its secret. What is stored has its own limit in Convex. */
export const BOT_EVENT_RATE_LIMIT: RateLimitConfig = {
  scope: "bot-event",
  limit: 60,
  windowMs: 60_000,
};

/** Calls to one bot's web address without its secret, counted apart so that the bot's own events still come in. */
export const BOT_EVENT_REFUSED_RATE_LIMIT: RateLimitConfig = {
  scope: "bot-event-refused",
  limit: 60,
  windowMs: 60_000,
};

/** Creating a bot's web address or replacing its secret. */
export const BOT_HOOK_RATE_LIMIT: RateLimitConfig = {
  scope: "bot-hook",
  limit: 10,
  windowMs: 60_000,
};

/** Commands of one Slack user. Each may start a run; the daily limit is in Convex. */
export const SLACK_COMMAND_RATE_LIMIT: RateLimitConfig = {
  scope: "slack-command",
  limit: 10,
  windowMs: 60_000,
};

/** Connect codes one Slack user may try. A code has 60 random bits and lives ten minutes. */
export const SLACK_CONNECT_RATE_LIMIT: RateLimitConfig = {
  scope: "slack-connect",
  limit: 5,
  windowMs: 10 * 60_000,
};

/** Creating a connect code writes a row. */
export const SLACK_CODE_RATE_LIMIT: RateLimitConfig = {
  scope: "slack-code",
  limit: 10,
  windowMs: 10 * 60_000,
};

/** Each builds the app in a sandbox of its own to take a picture of one page. */
export const PINNED_PAGE_RATE_LIMIT: RateLimitConfig = {
  scope: "pinned-page",
  limit: 10,
  windowMs: 60 * 60_000,
};

/** Standard 429 response with a `Retry-After` header. */
export function rateLimitedResponse(result: RateLimitResult): Response {
  return Response.json(
    {
      ok: false,
      error: `Too many requests. Try again in ${result.retryAfterSeconds} second(s).`,
    },
    {
      status: 429,
      headers: { "Retry-After": String(result.retryAfterSeconds) },
    },
  );
}

/** Shared by subscription controls and the separate portal route. */
export const BILLING_MANAGEMENT_RATE_LIMIT: RateLimitConfig = {
  scope: "billing-management", limit: 5, windowMs: 60_000,
};
