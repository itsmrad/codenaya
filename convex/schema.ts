import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

export const billingOperatorAuditValidator = v.object({
  action: v.string(), operator: v.string(), reason: v.string(), at: v.number(),
  previousState: v.optional(v.string()),
  // Where the reviewed proof is kept, such as a ticket id (closeDeletionSupport only).
  evidence: v.optional(v.string()),
});

export const todoValidator = v.object({
  title: v.string(),
  status: v.union(v.literal("pending"), v.literal("in_progress"), v.literal("done")),
});

/** A new app's sketch (#347), as `sketchSchema` in features/genesis leaves it: short plain text and checked colours. */
export const sketchContentValidator = v.object({
  name: v.string(),
  layout: v.union(v.literal("site"), v.literal("dashboard"), v.literal("list"), v.literal("shop")),
  font: v.union(v.literal("sans"), v.literal("serif"), v.literal("rounded"), v.literal("mono")),
  background: v.string(),
  surface: v.string(),
  text: v.string(),
  accent: v.string(),
  menu: v.array(v.string()),
  headline: v.string(),
  intro: v.string(),
  action: v.string(),
  sections: v.array(v.object({
    title: v.string(),
    items: v.array(v.object({ title: v.string(), text: v.string() })),
  })),
});

/** One thing a run has to prove (#348). Bounded: see proof-points.ts. */
export const proofPointValidator = v.object({
  text: v.string(),
  status: v.union(v.literal("unchecked"), v.literal("verified"), v.literal("failed")),
  // Why it is not verified, in Codenaya's words.
  note: v.optional(v.string()),
  // What was done in the app to check it, one line each, as the agent chose it.
  steps: v.optional(v.array(v.string())),
  // The steps are not the ones it was first checked with.
  changed: v.optional(v.literal(true)),
  // The app after the last step. Also has a `chatImages` row.
  pictureId: v.optional(v.id("_storage")),
  // It had a picture, which made room for those of newer runs.
  pictureGone: v.optional(v.literal(true)),
});

/** What came of comparing the pinned pages with their pictures (#349). Bounded: MAX_PINNED_PAGES. */
export const pinCheckValidator = v.object({
  state: v.union(v.literal("running"), v.literal("done")),
  // Why nothing was compared, in Codenaya's words.
  note: v.optional(v.string()),
  pages: v.array(v.object({
    pinId: v.id("pinnedPages"),
    path: v.string(),
    result: v.union(v.literal("same"), v.literal("changed"), v.literal("unknown")),
    note: v.optional(v.string()),
  })),
});

/**
 * One row of an agent run, recorded for display only (the chat panel's
 * "Worked for Xs" block). `targets` are human-readable paths, URLs or env keys,
 * never document ids or values. Upserted by `id` (the tool call id), so a
 * replayed agent turn rewrites the same rows instead of adding new ones.
 */
export const messageStepValidator = v.object({
  id: v.string(),
  kind: v.union(v.literal("tool"), v.literal("thinking")),
  tool: v.optional(v.string()),
  targets: v.optional(v.array(v.string())),
  text: v.optional(v.string()),
  status: v.union(v.literal("running"), v.literal("done"), v.literal("error")),
  error: v.optional(v.string()),
  startedAt: v.number(),
  endedAt: v.optional(v.number()),
  // Known-error recipes matched in the tool's error output (#334).
  recipeIds: v.optional(v.array(v.string())),
  // A "thinking" step that holds the agent's own words to the user, not its
  // reasoning. Absent on steps recorded before the two were told apart.
  words: v.optional(v.literal(true)),
  // A checkBuild step: what the check looked at and what it did not, in plain
  // words. Absent on failed checks and on older steps.
  checks: v.optional(v.object({ checked: v.array(v.string()), notChecked: v.array(v.string()) })),
  // What became of a swarm helper ("Pages finished"): the helper it is about (ADR 0027).
  agentTaskId: v.optional(v.id("agentTasks")),
});

/** Stable task identity and instructions, supplied once by the orchestrator. */
export const agentTaskInputValidator = v.object({
  taskId: v.string(),
  role: v.union(v.literal("worker"), v.literal("sub-orchestrator")),
  title: v.string(),
  brief: v.string(),
  ownedPaths: v.array(v.string()),
  modelId: v.string(),
  model: v.string(),
  /** A sub-orchestrator's worker: its parent's taskId (its own is `<parent>/<child>`). */
  parentTaskId: v.optional(v.string()),
});

export const agentTaskStatusValidator = v.union(
  v.literal("queued"),
  v.literal("running"),
  v.literal("done"),
  v.literal("error"),
);

/**
 * Why a run was stopped as stuck (#306): the loop it was in, the file in the
 * loop (by path, or by id for calls made before #292), and the repeated error
 * with its normalised signature (for the next run).
 */
/** A preview element picked in Select mode (#227); shape of selectedElementSchema. */
export const selectedElementValidator = v.object({
  tag: v.string(),
  id: v.optional(v.string()),
  classes: v.optional(v.array(v.string())),
  text: v.string(),
  domPath: v.string(),
  outerHTML: v.string(),
  siblingText: v.optional(v.string()),
});

export const stuckRunValidator = v.object({
  reason: v.union(
    v.literal("repeated-error"),
    v.literal("repeated-write"),
    v.literal("repeated-syntax-error"),
    v.literal("repeated-calls"),
  ),
  fileId: v.optional(v.string()),
  path: v.optional(v.string()),
  error: v.optional(v.string()),
  signature: v.optional(v.string()),
});

export const aiProviderValidator = v.union(
  v.literal("openrouter"),
  v.literal("openai"),
  v.literal("anthropic"),
  v.literal("groq"),
  v.literal("custom"),
  // A ChatGPT account the user signed in with, not a key (ADR 0025).
  v.literal("chatgpt"),
);

/** Providers the Codenaya platform key can run on (`NEXT_PUBLIC_AI_PROVIDER`). */
export const platformProviderValidator = v.union(
  v.literal("openrouter"),
  v.literal("openai"),
  v.literal("anthropic"),
  v.literal("groq"),
);

/**
 * A model the admin made available to users on the platform key. `tools` is
 * "reported" when the provider's API said it supports tool calling, and
 * "confirmed" when the API didn't say and the admin vouched for it. Prices are
 * required: an enabled model is never unpriced (USD per 1M tokens).
 */
export const platformModelValidator = v.object({
  id: v.string(),
  name: v.string(),
  vendor: v.string(),
  contextLength: v.optional(v.number()),
  vision: v.boolean(),
  tools: v.union(v.literal("reported"), v.literal("confirmed")),
  inputUsdPerMTok: v.number(),
  outputUsdPerMTok: v.number(),
});

/**
 * A route's price, USD per 1M tokens (ADR 0010). "blended" is one number for
 * input and output alike; "split" prices them apart.
 */
export const modelPricingValidator = v.union(
  v.object({ mode: v.literal("blended"), usdPerMTok: v.number() }),
  v.object({
    mode: v.literal("split"),
    inputUsdPerMTok: v.number(),
    outputUsdPerMTok: v.number(),
  }),
);

/**
 * Who may pick a catalog model: everyone, or GitHub promo claimants only
 * (ADR 0009). "promo_counted" runs use the claim's counted runs.
 */
export const modelAccessValidator = v.union(
  v.literal("everyone"),
  v.literal("promo_counted"),
  v.literal("promo_unlimited"),
);

/**
 * A catalog model's spend caps in USD at its catalog price (ADR 0012): per
 * user and across the site, over a period that resets on `resets`. A missing
 * cap is no cap. See `features/billing/model-spend.ts`.
 */
export const spendLimitValidator = v.object({
  perUserUsd: v.optional(v.number()),
  totalUsd: v.optional(v.number()),
  resets: v.union(v.literal("daily"), v.literal("weekly"), v.literal("monthly"), v.literal("never")),
});

/**
 * One model of the platform catalog and the provider route that serves it
 * (ADR 0010). `id` is stable across provider switches: users pick it,
 * preferences and messages record it. `providerModelId` is what the provider's
 * API is called with. `tools` as in `platformModelValidator`. A `hidden` model
 * keeps its route and price but isn't offered to users.
 */
export const catalogModelValidator = v.object({
  id: v.string(),
  name: v.string(),
  vendor: v.string(),
  provider: platformProviderValidator,
  providerModelId: v.string(),
  contextLength: v.optional(v.number()),
  vision: v.boolean(),
  tools: v.union(v.literal("reported"), v.literal("confirmed")),
  pricing: modelPricingValidator,
  access: modelAccessValidator,
  hidden: v.boolean(),
  spendLimit: v.optional(spendLimitValidator),
});

/** A credit account's plan (ADR 0011); see `PLANS` in `features/billing/plans.ts`. */
export const planIdValidator = v.union(v.literal("free"), v.literal("pro"));
export const billingModeValidator = v.union(v.literal("test_mode"), v.literal("live_mode"));
export const billingPurchaseTermsValidator = v.object({
  sku: v.union(v.literal("pro_monthly"), v.literal("top_up")),
  catalogVersion: v.string(),
  productId: v.string(),
  quantity: v.number(),
  credits: v.number(),
});
/**
 * A provider poll window in progress (convex/billingPoll.ts): fixed creation-time bounds, the next
 * 0-based page per list still to read (absent once read), and whether a checkout-release blocker
 * was seen on an earlier page.
 */
export const billingPollWindowValidator = v.object({
  since: v.number(),
  until: v.number(),
  pages: v.object({
    payments: v.optional(v.number()), refunds: v.optional(v.number()),
    disputes: v.optional(v.number()), subscriptions: v.optional(v.number()),
  }),
  blocked: v.boolean(),
});
export const billingCancellationProgressValidator = v.object({
  generation: v.number(), inputRevision: v.number(), until: v.number(),
  phase: v.union(v.literal("subscriptions"), v.literal("knownSubscriptions"), v.literal("payments"), v.literal("purchases"), v.literal("done")),
  page: v.number(), offset: v.number(), cursor: v.union(v.string(), v.null()), blocked: v.boolean(),
});
export const billingGrantKindValidator = v.union(v.literal("current_period"), v.literal("rollover"), v.literal("top_up"));
export const billingResourceIdsValidator = v.object({
  sessionId: v.optional(v.string()),
  paymentId: v.optional(v.string()),
  subscriptionId: v.optional(v.string()),
});
/** Who pays for a run (ADR 0011). Only "platform" runs cost credits. */
export const runSourceValidator = v.union(v.literal("platform"), v.literal("promo"), v.literal("byok"));

/** What is known about a model call before its answer, at the route's price. */
export const openModelCallValidator = v.object({
  source: runSourceValidator,
  // The model that runs, when it differs from the one the message or task names.
  modelId: v.optional(v.string()),
  model: v.optional(v.string()),
  inputTokens: v.number(),
  cacheReadTokens: v.number(),
  inputUsd: v.number(),
  outputUsdPerMTok: v.number(),
  // The run's totals before this call: the ledger can already hold the call itself.
  before: v.object({
    inputTokens: v.number(),
    outputTokens: v.number(),
    cacheReadTokens: v.number(),
    cacheWriteTokens: v.number(),
    fullPriceCacheTokens: v.optional(v.number()),
    costUsd: v.number(),
  }),
});

/** Workspace layouts (#524); "board" is the agent board (#525), shown only while swarm is on. */
export const workspaceModeValidator = v.union(v.literal("ide"), v.literal("chat"), v.literal("board"));

/**
 * The model an assistant message was produced with. `keyId` is set when the
 * run used the user's own key (BYOK), which is what billing reads to charge no
 * credits. `label` is the "provider · model" shown on the run block.
 */
export const runModelValidator = v.object({
  keyId: v.optional(v.id("aiProviderKeys")),
  modelId: v.string(),
  label: v.string(),
  // Platform runs since ADR 0010: the provider whose key served it.
  provider: v.optional(platformProviderValidator),
});

/** A short tour of a run's changes (`runReports`). Bounded by `cleanTour` before it is saved. */
export const runTourValidator = v.object({
  summary: v.string(),
  groups: v.array(v.object({ title: v.string(), what: v.string(), why: v.string(), files: v.array(v.string()) })),
  tryOut: v.array(v.string()),
});

/** A problem a second model found in a run's changes, and what the owner did with it. */
export const runProblemValidator = v.object({
  title: v.string(),
  detail: v.string(),
  file: v.optional(v.string()),
  line: v.optional(v.number()),
  state: v.optional(v.union(v.literal("sent"), v.literal("not_important"))),
});

/** Where a new project came from (`project_created`). */
export const projectSourceValidator = v.union(
  v.literal("landing"),
  v.literal("dashboard"),
  v.literal("template"),
  v.literal("import"),
  v.literal("remix"),
  v.literal("duplicate"),
);

/**
 * Fields every activation event has. The Clerk user id is the only identifier
 * kept: no prompt text, file names, emails or IPs, so props carry no strings
 * (#339; `activationEvents.test.ts` checks this).
 */
const activationEventFields = {
  userId: v.string(),
  projectId: v.optional(v.id("projects")),
  at: v.number(),
};

const activationEventValidator = v.union(
  v.object({ ...activationEventFields, name: v.literal("signed_up") }),
  v.object({
    ...activationEventFields,
    name: v.literal("project_created"),
    props: v.object({ source: projectSourceValidator }),
  }),
  v.object({
    ...activationEventFields,
    name: v.literal("run_started"),
    props: v.object({ firstBuild: v.boolean() }),
  }),
  v.object({ ...activationEventFields, name: v.literal("first_build_started") }),
  v.object({
    ...activationEventFields,
    name: v.literal("run_finished"),
    props: v.object({
      outcome: v.union(v.literal("ok"), v.literal("error"), v.literal("cancelled")),
      firstBuild: v.boolean(),
      // A bot found nothing to report, so its project isn't marked as newly finished.
      quiet: v.optional(v.literal(true)),
    }),
  }),
  v.object({ ...activationEventFields, name: v.literal("package_json_ready") }),
  v.object({
    ...activationEventFields,
    name: v.literal("sandbox_running"),
    props: v.object({ installMs: v.number(), bootMs: v.number() }),
  }),
  v.object({ ...activationEventFields, name: v.literal("first_preview_shown") }),
  v.object({
    ...activationEventFields,
    name: v.literal("first_publish_or_export"),
    props: v.object({ kind: v.union(v.literal("publish"), v.literal("export")) }),
  }),
);

/** What the owner picks for a share link (`projects.createShareLink`). */
export const shareOptionsValidator = v.object({
  mode: v.union(v.literal("snapshot"), v.literal("latest")),
  minutes: v.union(v.literal(0), v.literal(15), v.literal(30), v.literal(60)),
  updateSnapshot: v.optional(v.boolean()),
});

/** The findings shown in a share review, plus explicit consent for a too-large project. */
export const acceptedFindingsValidator = v.object({ ids: v.array(v.string()), tooLarge: v.boolean() });

/** How a project is installed, started and built; absent fields are automatic. Checked by `validSetup`. */
export const setupCommandsValidator = v.object({
  installCommand: v.optional(v.string()),
  devCommand: v.optional(v.string()),
  buildCommand: v.optional(v.string()),
  port: v.optional(v.number()),
});

/** A project's brand theme (#302). `font` is a `THEME_FONTS` id; colours are `#rrggbb`. */
export const projectThemeValidator = v.object({
  primary: v.string(),
  accent: v.string(),
  radius: v.number(),
  font: v.string(),
  defaultMode: v.union(v.literal("light"), v.literal("dark"), v.literal("system")),
});

/** The style of a first build, by the names in `design-kits/style.ts`. */
export const styleUsedValidator = v.object({ world: v.optional(v.string()), kit: v.string(), fonts: v.string() });

/** What a pull request holds (ADR 0018). */
const sentCommitFields = {
  branch: v.string(),
  // The commit on `branch` above that matches the project as of `headAt`.
  headSha: v.string(),
  headAt: v.number(),
  // The linked branch had moved past the last sync when this was sent.
  baseMoved: v.boolean(),
};

/** A project's link to its GitHub repo (#343). */
export const githubSyncValidator = v.object({
  repo: v.string(), // "owner/name"
  branch: v.string(),
  // The commit on `branch` that matches the project as of `lastSyncedAt`.
  lastSyncedSha: v.string(),
  lastSyncedAt: v.number(),
  // Set while the remote branch has moved on: pushes go to the sync branch
  // instead, continuing from this commit and time.
  syncBranchSha: v.optional(v.string()),
  syncBranchAt: v.optional(v.number()),
  // The pull request holding changes `branch` doesn't have yet (ADR 0018).
  // The fields above stay as they were until GitHub says it was merged.
  pullRequest: v.optional(v.object({ number: v.number(), url: v.string(), ...sentCommitFields })),
  // Saved before a new pull request's branch is created, so one that was opened
  // by a job that then stopped is found by its branch. Never beside `pullRequest`.
  opening: v.optional(v.object(sentCommitFields)),
  // Set once only picked files were pushed: the times above stayed as they
  // were, since the runs after them still hold unsent changes. Also once the
  // second repository was removed: the next push is one commit (ADR 0022).
  picked: v.optional(v.boolean()),
});

export const importInfoValidator = v.object({
  source: v.optional(v.literal("other-builder")),
  envVarNames: v.array(v.string()),
  // Files left out of the import; only the first few paths are kept.
  skippedFiles: v.optional(v.array(v.string())),
  skippedCount: v.optional(v.number()),
});

/** What an owner sets on a bot (ADR 0017); limits in src/features/bots/limits.ts. */
export const botFieldsValidator = v.object({
  name: v.string(),
  // A glyph name from BOT_MARKS. The server accepts only those names, and
  // update validates the whole bot, so a mark in use must not be removed
  // from BOT_MARKS without a migration.
  mark: v.optional(v.string()),
  instructions: v.string(),
  /** `keyId` means the owner's own key; without it the platform runs the model. */
  model: v.object({ keyId: v.optional(v.id("aiProviderKeys")), modelId: v.string() }),
  // Allowlists, bounded by what the project has. A name or id that no longer resolves grants nothing.
  toolNames: v.array(v.string()),
  skillKeys: v.array(v.string()),
  connectionIds: v.array(v.id("projectConnections")),
  /** The bots of the same project it may hand work to; unset means none. */
  handoffBotIds: v.optional(v.array(v.id("bots"))),
  creditsPerRun: v.number(),
  creditsPerDay: v.number(),
  enabled: v.boolean(),
});

/** When a bot starts by itself, as its owner sets it; rules in src/features/bots/schedule.ts. */
export const botScheduleValidator = v.object({
  every: v.union(v.literal("hour"), v.literal("6hours"), v.literal("day"), v.literal("weekdays"), v.literal("week")),
  time: v.string(),
  weekday: v.optional(v.number()),
  timeZone: v.string(),
  /** Skips a due time when no project file changed since the bot's last completed run. */
  onlyIfChanged: v.optional(v.boolean()),
  /** Its runs only read files and suggest what to do next (`bots.suggestions`). */
  suggestOnly: v.optional(v.boolean()),
});

/** What started a bot run. */
export const botRunTriggerValidator = v.union(
  v.literal("manual"), v.literal("schedule"), v.literal("handoff"), v.literal("event"),
);

/** Who stopped a bot run: its owner, a message sent in the project, or a limit. */
export const botRunStoppedByValidator = v.union(
  v.literal("owner"),
  v.literal("user_message"),
  v.literal("limit"),
);

/** Work a bot run asked to hand to another bot. "waiting" until that bot's run is admitted or the hand-off is over. */
export const botHandoffValidator = v.object({
  botId: v.id("bots"),
  botName: v.string(),
  // The first bot's words: data for the next one, never its owner's request.
  brief: v.string(),
  status: v.union(v.literal("waiting"), v.literal("started"), v.literal("refused")),
  // The run it started.
  runId: v.optional(v.id("botRuns")),
  // Why it started nothing, for the owner to read.
  reason: v.optional(v.string()),
  // Set when the owner decided it in a pipeline, not the bot.
  approvedAt: v.optional(v.number()),
  // Then also: the same stage again, not the next one, and what the owner wrote.
  sentBack: v.optional(v.literal(true)),
  note: v.optional(v.string()),
});

/** One stage of a pipeline: a bot of the project and what it should do there. */
export const pipelineStageValidator = v.object({ botId: v.id("bots"), instruction: v.string() });

/** What a pipeline's owner wants from one run of a stage. All of it is their own words. */
export const stageTaskValidator = v.object({
  instruction: v.string(),
  // Written when they approved the stage before it, or sent this one back.
  note: v.optional(v.string()),
  // This stage ran already, and they want it done again.
  sentBack: v.optional(v.literal(true)),
});

/** How the last publish of a project to its owner's host went. */
export const hostedSiteStateValidator = v.union(
  v.literal("sending"),
  v.literal("building"),
  v.literal("ready"),
  v.literal("failed"),
);

/** A sealed API key as `sealProviderKey` returns it: one bundle, always written together. */
export const sealedKeyFields = {
  secretRef: v.string(),
  kekProvider: v.string(),
  kekKeyId: v.string(),
  wrappedDek: v.string(),
  ciphertext: v.string(),
  iv: v.string(),
  authTag: v.string(),

  // Last four characters only, e.g. "••••3f2a".
  maskedPreview: v.string(),
  // First 12 hex chars of a KEK-keyed HMAC of the key, set on save (#614).
  // Keys saved before it have none; pickers then fall back to maskedPreview.
  fingerprint: v.optional(v.string()),
};

/**
 * How a sender proves itself at a bot's web address (ADR 0017). Of a bearer
 * secret only the hash is kept; checking a signature takes the secret itself, so it is sealed.
 */
export const botHookCheckValidator = v.union(
  v.object({ kind: v.literal("bearer"), secretHash: v.string() }),
  v.object({ kind: v.literal("signature"), ...sealedKeyFields }),
);

/** What an agent can wait for. Filled in from the project's own rows, never by the model. */
export const chatWaitTargetValidator = v.union(
  v.object({ kind: v.literal("publish") }),
  v.object({ kind: v.literal("github_checks"), repo: v.string(), sha: v.string() }),
  v.object({ kind: v.literal("bot_event"), botId: v.id("bots"), botName: v.string() }),
);

export const keyStatusValidator = v.union(v.literal("active"), v.literal("invalid"));

/** A template of ours in a user's sandbox account. Sandboxes start from `<templateId>:<buildId>`. */
const sandboxTemplateValidator = v.object({
  name: v.string(),
  templateId: v.string(),
  buildId: v.string(),
  // The recipe it was built from (template-recipe.ts).
  recipeVersion: v.number(),
});

/** Where a project's sandboxes run: Codenaya's account, or one of the owner's connections. */
export const sandboxChoiceValidator = v.union(v.literal("platform"), v.id("sandboxConnections"));

/** The technical details a problem report may carry (features/feedback/report.ts). */
export const feedbackDetailsValidator = v.object({
  page: v.optional(v.string()),
  projectId: v.optional(v.string()),
  version: v.optional(v.string()),
  browser: v.optional(v.string()),
  window: v.optional(v.string()),
});

/** Why a run ended the way it did, when it did not simply finish. */
export const messageEndingValidator = v.union(
  v.literal("step_limit"),
  v.literal("cut_off"),
  v.literal("credits"),
  // The project's own limit in credits for one run.
  v.literal("run_limit"),
  v.literal("key"),
  v.literal("account"),
  v.literal("refused"),
  v.literal("error"),
  v.literal("build_failed"),
  v.literal("build_unverified"),
  // Its files were put back to how they were before it.
  v.literal("undone"),
  // The usage limit of the user's ChatGPT plan.
  v.literal("plan_limit"),
);

/** What the agent asks about first: only deletions, or every change. */
export const askBeforeValidator = v.union(v.literal("deletes"), v.literal("changes"));

/** How hard the agent thinks. Absent: the model's own default. */
export const thinkingEffortValidator = v.union(v.literal("quick"), v.literal("deep"));

/** A style world by its name, and the seed that chose its colours. */
export const styleWorldValidator = v.object({ name: v.string(), seed: v.string() });

export default defineSchema({
  /**
   * First-party product events on the way from sign-up to a first preview
   * (#339). Written by `convex/activationEvents.ts`, read from the dashboard
   * with `activationEvents:report`. Deleted with the user.
   */
  activationEvents: defineTable(activationEventValidator)
    .index("by_userId_and_name_and_at", ["userId", "name", "at"])
    .index("by_projectId_and_name_and_at", ["projectId", "name", "at"])
    .index("by_projectId_and_name_and_firstBuild", ["projectId", "name", "props.firstBuild"])
    .index("by_name_and_at", ["name", "at"]),

  /**
   * Profile mirror of a Clerk user, kept in sync by the Clerk webhook
   * (`convex/http.ts`). Ownership everywhere else stays keyed on
   * `identity.subject`, which is this row's `clerkUserId`.
   *
   * A deleted user keeps a tombstone (`deletedAt`) so a late or replayed
   * `user.updated` event cannot recreate the row after its data was purged.
   */
  users: defineTable({
    clerkUserId: v.string(),
    email: v.optional(v.string()),
    /** Clerk's status for `email` itself, from the webhook. Unset: not known yet. */
    emailVerified: v.optional(v.boolean()),
    name: v.optional(v.string()),
    imageUrl: v.optional(v.string()),
    deletedAt: v.optional(v.number()),
    updatedAt: v.number(),
  }).index("by_clerkUserId", ["clerkUserId"]),

  projects: defineTable({
    name: v.string(),
    // "generated": a random name the first conversation title may replace
    // (#288). Unset for user-chosen names; renaming clears it.
    nameSource: v.optional(v.literal("generated")),
    ownerId: v.string(),
    updatedAt: v.number(),
    // Set at creation from a prompt, whose project is seeded with the starter,
    // and cleared by the first run that writes files (#338). Unset on older
    // projects, where "no package.json yet" still marks the first build.
    firstBuildPending: v.optional(v.boolean()),
    importInfo: v.optional(importInfoValidator),
    importStatus: v.optional(
      v.union(
        v.literal("importing"),
        v.literal("completed"),
        v.literal("failed"),
      ),
    ),
    // Why the last import failed, when it can say.
    importError: v.optional(v.string()),
    exportStatus: v.optional(
      v.union(
        v.literal("exporting"),
        v.literal("completed"),
        v.literal("failed"),
        v.literal("cancelled"),
      ),
    ),
    exportRepoUrl: v.optional(v.string()),
    // Why the last GitHub job failed, when it can say (#343).
    exportError: v.optional(v.string()),
    // The GitHub repo this project pushes to (#343), set by the first export.
    githubSync: v.optional(githubSyncValidator),
    // A second repository, in one folder of the project (ADR 0022; convex/folderRepo.ts).
    // `path` finds the folder once an undo made it again with another id. Until
    // `ready`, its files are not all here.
    folderRepo: v.optional(
      v.object({ folderId: v.id("files"), path: v.string(), sync: githubSyncValidator, ready: v.boolean() }),
    ),
    // Set while the owner lets the agent fix failed checks of the project's pull
    // request by itself: at most this many tries per push, and what became of the last.
    fixFailedChecks: v.optional(
      v.object({ tries: v.union(v.literal(1), v.literal(2)), note: v.optional(v.string()) }),
    ),
    // The "Before pull" checkpoint of the pull allowed to write files (#343).
    // Any later sync status (a cancel, a push, another pull) clears it.
    activePullCheckpointId: v.optional(v.id("checkpoints")),
    settings: v.optional(
      setupCommandsValidator.extend({
        // Absent on overrides from before automatic commands (#872): those are ignored.
        setBy: v.optional(v.union(v.literal("user"), v.literal("agent"))),
        // When the project last started with exactly these commands.
        workedAt: v.optional(v.number()),
      })
    ),
    // Always-on agent instructions from the owner (#299), at most
    // MAX_PROJECT_INSTRUCTIONS_LENGTH characters.
    instructions: v.optional(v.string()),
    // Saved notes from the owner's corrections (#630), at most
    // MAX_PROJECT_NOTES; managed by convex/projectNotes.ts.
    notes: v.optional(
      v.array(v.object({ id: v.string(), text: v.string(), createdAt: v.number() })),
    ),
    // Brand theme every agent run applies (#302); validated by `validateTheme`.
    theme: v.optional(projectThemeValidator),
    // The design kit picked for the first build. The run checks the name: kits come and go.
    designKit: v.optional(v.string()),
    // The style the first build got, so that the owner's next apps look different. Names from our
    // own lists only, nothing the owner wrote; `world` is absent when it matches none of them.
    styleUsed: v.optional(styleUsedValidator),
    // The style card picked in the questions before the first build. Never together with a kit.
    styleWorld: v.optional(styleWorldValidator),
    // What the agent asks the owner about before doing it. Absent: nothing.
    askBefore: v.optional(askBeforeValidator),
    // The most credits one run may use, set by the owner. Absent: all they have left.
    runCreditLimit: v.optional(v.number()),
    thinkingEffort: v.optional(thinkingEffortValidator),
    // Whether a run lists what it has to prove and checks it (#348). Uses more credits.
    proof: v.optional(v.literal(true)),
    // Absent means the owner's default connection, then Codenaya's account.
    // May outlive its connection; `sandboxConnections.resolve` reports that.
    sandboxChoice: v.optional(sandboxChoiceValidator),
    // Set when the owner deletes the project. The project is hidden at once
    // while `projects.deleteBatch` removes its data in the background.
    deletingAt: v.optional(v.number()),
    // Set when the owner archives the project. Hidden from normal lists; opening it still works.
    archivedAt: v.optional(v.number()),
    // Bumped by every env change and project delete; a secret runtime is
    // admitted only at the current value (convex/runtimeHandles.ts). Absent = 0.
    envGeneration: v.optional(v.number()),
    // Website-only share link: 128 random bits, hex; legacy /s URLs redirect.
    shareToken: v.optional(v.string()),
    shareEnabled: v.optional(v.boolean()),
    shareMode: v.optional(v.union(v.literal("snapshot"), v.literal("latest"))),
    shareCheckpointId: v.optional(v.id("checkpoints")),
    // The number the newest checkpoint got; the next one counts on from here.
    lastVersion: v.optional(v.number()),
    shareKeepLiveMinutes: v.optional(v.union(v.literal(0), v.literal(15), v.literal(30), v.literal(60))),
    shareKeepLiveUntil: v.optional(v.number()),
    // Set when the owner chose "Continue anyway" on the share link's secret scan:
    // digests of the accepted findings, at most MAX_FINDINGS (share-findings.ts),
    // or null when the project was too large to scan. Never the values.
    shareSecretScanAcknowledged: v.optional(
      v.object({ at: v.number(), findings: v.union(v.array(v.string()), v.null()) }),
    ),
    publicPreview: v.optional(v.object({
      lease: v.string(), revision: v.string(), desiredRevision: v.optional(v.string()), until: v.number(),
      sandboxId: v.optional(v.string()), url: v.optional(v.string()),
      ready: v.boolean(), failed: v.optional(v.boolean()),
    })),
  })
    .index("by_owner", ["ownerId"])
    // For the dashboard's recent chats.
    .index("by_ownerId_and_updatedAt", ["ownerId", "updatedAt"])
    .index("by_ownerId_and_publicPreview_until", ["ownerId", "publicPreview.until"])
    .index("by_shareToken", ["shareToken"]),

  /**
   * Denormalized running totals, one row per `name`, so public pages can show
   * a number without scanning a table. See `convex/stats.ts`.
   */
  counters: defineTable({
    name: v.string(),
    value: v.number(),
  }).index("by_name", ["name"]),

  files: defineTable({
    projectId: v.id("projects"),
    parentId: v.optional(v.id("files")),
    name: v.string(),
    type: v.union(v.literal("file"), v.literal("folder")),
    // Legacy: text moved to `fileContents` (#412); kept until the backfill has run everywhere.
    content: v.optional(v.string()),
    storageId: v.optional(v.id("_storage")), // Binary files only
    // Locked by the user from AI edits; covers a folder's descendants (#307).
    locked: v.optional(v.boolean()),
    updatedAt: v.number(),
  })
    .index("by_project", ["projectId"])
    .index("by_project_and_locked", ["projectId", "locked"])
    .index("by_parent", ["parentId"])
    .index("by_project_and_parent_and_name", ["projectId", "parentId", "name"])
    .index("by_storageId", ["storageId"]),

  /**
   * A text file's content, kept out of `files` so listing a project reads only
   * metadata (#412). One row per text file; see `convex/fileContents.ts`.
   */
  fileContents: defineTable({
    fileId: v.id("files"),
    // Lets project-wide reads and cascades use one index range.
    projectId: v.id("projects"),
    content: v.string(),
    // When the text was last written, by anyone. Unset on rows from before it was recorded.
    updatedAt: v.optional(v.number()),
  })
    .index("by_file", ["fileId"])
    .index("by_project", ["projectId"]),

  /**
   * The project's files just before an agent run (#43), restorable from the
   * chat. One row per run, keyed by its assistant message; see
   * `convex/checkpoints.ts`.
   */
  checkpoints: defineTable({
    projectId: v.id("projects"),
    // The run it was taken before. Unset for a snapshot taken before a GitHub
    // pull (#343), a restore or a manual delete (#259).
    messageId: v.optional(v.id("messages")),
    // The prompt that started the run, for the history list.
    label: v.string(),
    fileCount: v.number(),
    // Counts up within the project, for the user to tell them apart. Unset on older ones.
    version: v.optional(v.number()),
    // On a snapshot taken before a restore: the endings that restore replaced, so
    // undoing it puts them back. Small: the runs since the restored checkpoint.
    replacedEndings: v.optional(v.array(v.object({ messageId: v.id("messages"), ending: v.optional(messageEndingValidator) }))),
    // Taken before a bot's run: these have a cap of their own (ADR 0017).
    byBot: v.optional(v.literal(true)),
    // The project's cover (`projectPictures`) at that moment. They share its blob.
    picture: v.optional(v.object({ storageId: v.id("_storage"), takenAt: v.number() })),
    // The second repository the project had then, and its folder (ADR 0022).
    folderRepo: v.optional(v.object({ path: v.string(), repo: v.string() })),
  })
    .index("by_project", ["projectId"])
    .index("by_message", ["messageId"])
    .index("by_picture_storageId", ["picture.storageId"]),

  /** One file or folder of a checkpoint. Binary files keep their blob. */
  checkpointFiles: defineTable({
    checkpointId: v.id("checkpoints"),
    projectId: v.id("projects"),
    path: v.string(),
    type: v.union(v.literal("file"), v.literal("folder")),
    content: v.optional(v.string()),
    storageId: v.optional(v.id("_storage")),
    locked: v.optional(v.boolean()),
  })
    // Path second: a run's diff reads only the paths it wrote (#225).
    .index("by_checkpoint_and_path", ["checkpointId", "path"])
    .index("by_project", ["projectId"])
    .index("by_storageId", ["storageId"]),

  conversations: defineTable({
    projectId: v.id("projects"),
    title: v.string(),
    updatedAt: v.number(),
    // Set on a bot run's conversation, so lists of the user's own chats can leave it out.
    botId: v.optional(v.id("bots")),
    // Set while the owner keeps the chat at the top, or has put it away.
    pinnedAt: v.optional(v.number()),
    archivedAt: v.optional(v.number()),
    // The agent reads only messages created from here on. Absent: the whole chat.
    contextStartsAt: v.optional(v.number()),
    // A lead chat: its owner's limits, and what of them is used. The credits are those of the runs it started (`leadId`).
    lead: v.optional(v.object({ maxChats: v.number(), started: v.number(), maxCredits: v.number(), creditsUsed: v.number() })),
    // The lead chat that started this one, and the reply it did so in.
    startedBy: v.optional(v.id("conversations")),
    startedByReply: v.optional(v.id("messages")),
  })
    .index("by_startedBy", ["startedBy"])
    .index("by_project", ["projectId"])
    .index("by_projectId_and_botId", ["projectId", "botId"])
    .index("by_projectId_and_botId_and_archivedAt", ["projectId", "botId", "archivedAt"])
    // For the dashboard's recent chats.
    .index("by_projectId_and_botId_and_archivedAt_and_updatedAt", ["projectId", "botId", "archivedAt", "updatedAt"]),

  messages: defineTable({
    conversationId: v.id("conversations"),
    projectId: v.id("projects"),
    role: v.union(v.literal("user"), v.literal("assistant")),
    content: v.string(),
    status: v.optional(
      v.union(
        v.literal("processing"),
        v.literal("completed"),
        v.literal("cancelled")
      )
    ),
    // Legacy: the Vercel Workflow run id, set by the retired Workflow backend
    // (ADR 0005). Kept because existing rows have it; nothing writes it now.
    workflowRunId: v.optional(v.string()),
    // Agent activity for the chat panel. Bounded: see MAX_MESSAGE_STEPS.
    steps: v.optional(v.array(messageStepValidator)),
    // Assistant messages only: the run's task checklist. Bounded: see run-todos.ts.
    todos: v.optional(v.array(todoValidator)),
    // Assistant messages only: what the run has to prove, in place of `todos` (#348).
    proofPoints: v.optional(v.array(proofPointValidator)),
    // When they were last checked: a file written after that check makes it worth nothing.
    proofCheckedAt: v.optional(v.number()),
    // Assistant messages only: how the project's pinned pages look after the run (#349).
    pinCheck: v.optional(pinCheckValidator),
    // When the run stopped (completed or cancelled), for "Worked for Xs".
    completedAt: v.optional(v.number()),
    // Assistant messages only: the model the run used.
    runModel: v.optional(runModelValidator),
    // Execution-bound admission; absent on older or not-yet-started replies.
    creditAdmission: v.optional(v.object({ runId: v.string(), limit: v.union(v.number(), v.null()), swarm: v.boolean() })),
    // Assistant messages only: the createImage calls that may have cost the user
    // money, by claim id. Bounded: at most the key's `imagesPerRun`.
    imageClaims: v.optional(v.array(v.string())),
    // A user's attached images, or the pictures an agent took of the app it tried. Bounded: see MAX_CHAT_IMAGES.
    images: v.optional(v.array(v.id("_storage"))),
    // User messages only: preview elements picked in Select mode (#227).
    // Bounded and length-capped by the messages route: see selected-elements.ts.
    elements: v.optional(v.array(selectedElementValidator)),
    // User messages only: sent during this reply's run, which read it on the way (ADR 0020).
    steeredInto: v.optional(v.id("messages")),
    // Both messages of a question asked beside the chat's run. Its reply only reads and is no run of the project (ADR 0024).
    aside: v.optional(v.literal(true)),
    // Assistant messages only: an explicit plan or swarm run.
    mode: v.optional(v.union(v.literal("plan"), v.literal("swarm"))),
    // Assistant messages only: the run was stopped going in circles (#306).
    stuck: v.optional(stuckRunValidator),
    // Assistant messages only: follow-up prompts shown as chips (#256).
    // Bounded: at most 3, of at most 100 characters each.
    suggestions: v.optional(v.array(v.string())),
    // Assistant messages only: the run that completed the project's first
    // build (#341), under which the chat offers publish and export once.
    firstBuild: v.optional(v.boolean()),
    // Assistant messages only: this run is a round of that goal.
    goalId: v.optional(v.id("chatGoals")),
    // Assistant messages only: a lead chat started this run, which counts toward that chat's credit limit.
    leadId: v.optional(v.id("conversations")),
    // Assistant messages only: why the run ended early or badly.
    ending: v.optional(messageEndingValidator),
    // Set when a later request took this message's place. Hidden from the chat and the agent.
    replacedAt: v.optional(v.number()),
  })
    .index("by_conversation", ["conversationId"])
    .index("by_conversationId_and_replacedAt", ["conversationId", "replacedAt"])
    .index("by_conversationId_and_role_and_replacedAt", ["conversationId", "role", "replacedAt"])
    .searchIndex("search_content", { searchField: "content", filterFields: ["projectId", "replacedAt"] })
    .index("by_project_status", ["projectId", "status"])
    // For the lost-run sweep in maintenance.ts.
    .index("by_status", ["status"]),

  /**
   * Messages waiting for the project's run to end (ADR 0020). `messageQueue.send`
   * deletes the row in the transaction that creates its messages.
   */
  queuedMessages: defineTable({
    projectId: v.id("projects"),
    conversationId: v.id("conversations"),
    // As it was sent, with the same limits as a message: see the messages route.
    content: v.string(),
    images: v.optional(v.array(v.id("_storage"))),
    elements: v.optional(v.array(selectedElementValidator)),
    mode: v.optional(v.union(v.literal("plan"), v.literal("swarm"))),
    // The user's pick, Auto included: checked again and resolved when it starts.
    model: v.optional(v.object({ keyId: v.optional(v.string()), modelId: v.string() })),
    source: v.optional(v.literal("fix")),
    // Lowest first, across the project.
    position: v.number(),
    // Why it no longer starts by itself, as shown. Unset: it goes next.
    paused: v.optional(v.string()),
    // Goes up with every edit, so a start can't send an older text.
    version: v.number(),
    // The running reply it was added to, which reads it at its next turn. Cleared when that run ends first.
    steer: v.optional(v.id("messages")),
    // The next round of that goal. A project has at most one, after everything else.
    goalId: v.optional(v.id("chatGoals")),
    // The lead chat whose task it is. Its run gets it.
    leadId: v.optional(v.id("conversations")),
  })
    .index("by_conversationId_and_position", ["conversationId", "position"])
    .index("by_projectId_and_paused_and_position", ["projectId", "paused", "position"]),

  /** A question the agent asks in the middle of a run, which waits for the answer. */
  runQuestions: defineTable({
    projectId: v.id("projects"),
    conversationId: v.id("conversations"),
    messageId: v.id("messages"),
    ownerId: v.string(),
    // The tool call that asked, so a replayed turn finds its own question.
    invocationId: v.string(),
    // The swarm helper that asks; unset when the run's own agent does.
    agentTaskId: v.optional(v.id("agentTasks")),
    question: v.string(),
    detail: v.optional(v.string()),
    options: v.array(v.object({ id: v.string(), label: v.string() })),
    // The owner may also answer in their own words.
    allowText: v.optional(v.boolean()),
    // Asks for this environment variable. Its value never comes here: the owner saves it with the project's others.
    envVarName: v.optional(v.string()),
    status: v.union(v.literal("pending"), v.literal("answered"), v.literal("expired")),
    answer: v.optional(v.object({ optionId: v.optional(v.string()), text: v.optional(v.string()) })),
    expiresAt: v.number(),
  })
    .index("by_messageId_and_invocationId", ["messageId", "invocationId"])
    .index("by_projectId", ["projectId"])
    .index("by_ownerId_and_status", ["ownerId", "status"]),

  /**
   * "Work until a goal is reached" (`chatGoals.ts`): each round is a message of
   * the queue. At most one is active in a project.
   */
  chatGoals: defineTable({
    projectId: v.id("projects"),
    conversationId: v.id("conversations"),
    ownerId: v.string(),
    text: v.string(),
    // The user's limits.
    maxRounds: v.number(),
    maxCredits: v.number(),
    // The user's pick, Auto included, for every round.
    model: v.optional(v.object({ keyId: v.optional(v.string()), modelId: v.string() })),
    status: v.union(v.literal("active"), v.literal("reached"), v.literal("stopped")),
    // Why it stopped, as shown.
    endReason: v.optional(v.string()),
    // The round that is going or waiting, from 1.
    round: v.number(),
    creditsUsed: v.number(),
    // Rounds in a row that changed no files.
    idleRounds: v.number(),
    // The last round that changed files left a build with errors.
    buildFailed: v.optional(v.boolean()),
    // What the agent said about the goal in that reply's run.
    report: v.optional(v.object({ messageId: v.id("messages"), met: v.boolean(), remaining: v.string() })),
    // Names of the environment variables its rounds asked the user for. A later round doesn't ask again.
    askedEnvVars: v.optional(v.array(v.string())),
    updatedAt: v.number(),
  })
    .index("by_conversationId", ["conversationId"])
    .index("by_projectId_and_status", ["projectId", "status"]),

  /**
   * A running reply's steps, apart from `messages` so a step write doesn't
   * re-send the whole thread. Written from the first step on; `endRun` copies
   * the steps to the message and deletes the row. Read it with `readRun`.
   */
  runLive: defineTable({
    messageId: v.id("messages"),
    projectId: v.id("projects"),
    // Bounded: see MAX_MESSAGE_STEPS.
    steps: v.array(messageStepValidator),
    // The last step write, for the lost-run sweep.
    heartbeatAt: v.number(),
  })
    .index("by_messageId", ["messageId"])
    .index("by_projectId", ["projectId"]),

  /**
   * The text of a running reply's current turn, apart from `runLive` so a text
   * write doesn't re-send the steps. One row per reply; `endRun` deletes it.
   */
  runText: defineTable({
    messageId: v.id("messages"),
    projectId: v.id("projects"),
    turn: v.number(),
    attempt: v.number(),
    // Characters dropped from the front: only the end of a long text is kept.
    start: v.number(),
    // Bounded: see MAX_LIVE_TEXT.
    text: v.string(),
    updatedAt: v.number(),
  })
    .index("by_messageId", ["messageId"])
    .index("by_projectId", ["projectId"]),

  /**
   * The model call a platform or promo run has started and not recorded yet: one
   * row per run, one per swarm worker. What `endRun` charges when a Stop lands on it.
   */
  openModelCalls: defineTable(openModelCallValidator.extend({
    messageId: v.id("messages"),
    projectId: v.id("projects"),
    agentTaskId: v.optional(v.id("agentTasks")),
    startedAt: v.number(),
  }))
    .index("by_messageId_and_agentTaskId", ["messageId", "agentTaskId"])
    .index("by_projectId", ["projectId"]),

  /**
   * One row per open request of the model relay (`modelRelay.ts`), which caps them.
   * A relay that died leaves its row, which stops counting once it expires.
   */
  relaySlots: defineTable({
    messageId: v.id("messages"),
    expiresAt: v.number(),
  }).index("by_expiresAt", ["expiresAt"]),

  /**
   * What a model wrote about a finished run on the owner's click: a `tour`, or
   * for `kind: "review"` the `problems`. Neither is set while it is written.
   */
  runReports: defineTable({
    projectId: v.id("projects"),
    messageId: v.id("messages"),
    startedAt: v.number(),
    kind: v.optional(v.literal("review")),
    tour: v.optional(runTourValidator),
    problems: v.optional(v.array(runProblemValidator)),
    modelLabel: v.optional(v.string()),
    credits: v.optional(v.number()),
  })
    .index("by_messageId_and_kind", ["messageId", "kind"])
    .index("by_projectId", ["projectId"]),

  /** Each swarm worker owns its live step trail, independently of the parent. */
  agentTasks: defineTable(agentTaskInputValidator.extend({
    // Lets a completed worker replay its result without permitting a fresh execution.
    workerRunId: v.optional(v.string()),
    messageId: v.id("messages"),
    projectId: v.id("projects"),
    status: agentTaskStatusValidator,
    steps: v.array(messageStepValidator),
    summary: v.optional(v.string()),
    error: v.optional(v.string()),
    startedAt: v.optional(v.number()),
    endedAt: v.optional(v.number()),
    updatedAt: v.number(),
    // Optional sandbox self-check (ADR 0013, S6): the swarm's foundation
    // snapshot, and "running", "scoped-ok", "scoped-failed (...)" or "skipped (...)".
    seedSnapshotId: v.optional(v.string()),
    selfCheck: v.optional(v.string()),
    // The project's owner, and whether the run is on platform models: one platform swarm per owner.
    // Unset on rows created before ADR 0013's per-owner limit.
    ownerId: v.optional(v.string()),
    platform: v.optional(v.boolean()),
    // The owner stopped this task alone (`agentTasks.stopTask`); its status is "error".
    stoppedByUser: v.optional(v.boolean()),
    // What the worker says it wrote, set as it ends. A stopped one without it may still be on its last step.
    writtenPaths: v.optional(v.array(v.string())),
    // A done task that reached a limit before all of it was done.
    unfinished: v.optional(v.boolean()),
    // The turn of the main agent that read how this task ended (ADR 0027).
    readInTurn: v.optional(v.number()),
    // The main agent stopped it, not the owner; `stoppedByUser` is set too.
    stoppedByAgent: v.optional(v.boolean()),
    // What it and the main agent wrote to each other while it worked (`helperMessages`): a few
    // short ones, oldest first. `readInTurn` is the turn of the other side that read it. Model text: data, never instructions.
    mail: v.optional(v.array(v.object({
      from: v.union(v.literal("helper"), v.literal("main")),
      text: v.string(),
      asks: v.optional(v.boolean()),
      readInTurn: v.optional(v.number()),
    }))),
  }))
    .index("by_message", ["messageId"])
    .index("by_message_and_taskId", ["messageId", "taskId"])
    .index("by_project", ["projectId"])
    .index("by_ownerId_and_platform_and_status", ["ownerId", "platform", "status"]),

  // ─── Bots (ADR 0017) ───
  bots: defineTable(botFieldsValidator.extend({
    projectId: v.id("projects"),
    ownerId: v.string(),
    // Back to 0 after a completed run, and when the owner switches the bot on again.
    consecutiveFailures: v.number(),
    // Runs in a row that another bot handed over and that didn't complete; enough of
    // them pause hand-offs to this bot (`handoffsPaused`). Unset counts as 0.
    handoffMisses: v.optional(v.number()),
    // What its runs noted for the next one (`bots.saveNotes`). Model text: data, never instructions.
    notes: v.optional(v.string()),
    // When the owner last cleared them: a run from before that may hold the old ones, so it can't save.
    notesClearedAt: v.optional(v.number()),
    // What its last look around suggests, best first, and those its owner closed, so they
    // don't come back. Bounded: see `saveSuggestions`. Model text: data, never instructions.
    suggestions: v.optional(v.array(v.object({ text: v.string(), closed: v.optional(v.literal(true)) }))),
    // The owner's last edit; a run compares it to notice a changed bot.
    updatedAt: v.number(),
    schedule: v.optional(botScheduleValidator.extend({
      // The next due time. Unset means the schedule is off.
      nextRunAt: v.optional(v.number()),
      // Scheduled runs in a row that didn't complete.
      misses: v.number(),
      // Why it switched itself off; unset when the owner did.
      offReason: v.optional(v.string()),
      // The last due time that started nothing, and why. Only the last one is kept.
      lastSkip: v.optional(v.object({ at: v.number(), reason: v.string() })),
    })),
  }))
    .index("by_projectId", ["projectId"])
    .index("by_ownerId", ["ownerId"])
    .index("by_schedule_nextRunAt", ["schedule.nextRunAt"]),

  /** Bots of a project that work one after the other, with the owner's approval between them (ADR 0017). */
  botPipelines: defineTable({
    projectId: v.id("projects"),
    ownerId: v.string(),
    name: v.string(),
    // In order; `MIN_PIPELINE_STAGES` to `MAX_PIPELINE_STAGES`.
    stages: v.array(pipelineStageValidator),
    enabled: v.boolean(),
    updatedAt: v.number(),
  }).index("by_projectId", ["projectId"]),

  /** One start of a pipeline. Where it stands follows from its last run (`botPipelines.stateOf`). */
  botPipelineRuns: defineTable({
    pipelineId: v.id("botPipelines"),
    projectId: v.id("projects"),
    ownerId: v.string(),
    // As they were at the start.
    stages: v.array(pipelineStageValidator.extend({ name: v.string() })),
    // In order, at most `MAX_RUNS_PER_PIPELINE`: a stage that was sent back has more than one.
    runs: v.array(v.object({ stage: v.number(), runId: v.id("botRuns") })),
    // One per click on Start.
    requestId: v.string(),
    // When the owner ended it instead of approving the next stage.
    endedAt: v.optional(v.number()),
  })
    .index("by_pipelineId", ["pipelineId"])
    .index("by_projectId", ["projectId"]),

  /**
   * One row per admitted bot run: the limits are counted here and a run is
   * stopped here. The run itself is an ordinary assistant message. Rows outlive
   * their bot, and go with the project.
   */
  botRuns: defineTable({
    botId: v.id("bots"),
    botName: v.string(),
    projectId: v.id("projects"),
    ownerId: v.string(),
    // One start per bot and key, however often it is retried.
    dedupeKey: v.string(),
    // Unset on rows from before schedules, which were all started by hand.
    trigger: v.optional(botRunTriggerValidator),
    // The run that handed work to this one, and the first run of the chain; both unset on that first run.
    parentRunId: v.optional(v.id("botRuns")),
    rootRunId: v.optional(v.id("botRuns")),
    // What this run hands on; at most one.
    handoff: v.optional(botHandoffValidator),
    depth: v.number(),
    // "running" from admission on; the other three are final.
    status: v.union(
      v.literal("running"),
      v.literal("completed"),
      v.literal("failed"),
      v.literal("stopped"),
    ),
    stoppedBy: v.optional(botRunStoppedByValidator),
    error: v.optional(v.string()),
    endedAt: v.optional(v.number()),
    // When its first model call was let through. A run without it cost nothing,
    // so it counts toward neither the day's limits nor the failures in a row.
    startedAt: v.optional(v.number()),
    // The bot's per-run cap at admission; counts toward its daily credits.
    reservedCredits: v.number(),
    // Set once the run's conversation and assistant message exist.
    conversationId: v.optional(v.id("conversations")),
    messageId: v.optional(v.id("messages")),
    // A trial: the bot only reads, and how it ends counts for nothing.
    trial: v.optional(v.literal(true)),
    // It only looks around and suggests: a scheduled run of a bot set to that.
    suggests: v.optional(v.literal(true)),
    // The project's files at admission (`filesState`), kept for a schedule that asks whether they changed.
    filesState: v.optional(v.string()),
    // It changed nothing and said there was nothing to report.
    nothingToReport: v.optional(v.literal(true)),
    // A stage of that pipeline run, and what its owner wants from it.
    pipelineRunId: v.optional(v.id("botPipelineRuns")),
    stageTask: v.optional(stageTaskValidator),
  })
    .index("by_botId_and_startedAt", ["botId", "startedAt"])
    .index("by_botId_and_dedupeKey", ["botId", "dedupeKey"])
    .index("by_ownerId_and_status", ["ownerId", "status"])
    .index("by_ownerId_and_handoff_status", ["ownerId", "handoff.status"])
    .index("by_projectId_and_status", ["projectId", "status"])
    .index("by_rootRunId", ["rootRunId"])
    .index("by_conversationId", ["conversationId"])
    .index("by_messageId", ["messageId"]),

  // The web address other services call to start a bot (convex/botEvents.ts); its id is in the address.
  // At most one per bot. Without a row nothing outside can start it.
  botHooks: defineTable({
    botId: v.id("bots"),
    projectId: v.id("projects"),
    ownerId: v.string(),
    check: botHookCheckValidator,
    // When the secret was made.
    secretAt: v.number(),
  })
    .index("by_botId", ["botId"])
    .index("by_projectId", ["projectId"]),

  // What came in there: the newest EVENTS_KEPT_PER_BOT of each bot, for its owner to read.
  botEvents: defineTable({
    botId: v.id("bots"),
    projectId: v.id("projects"),
    ownerId: v.string(),
    // A hash of the sender's id for the event (`hasId`) or of its content, to know one that comes twice.
    key: v.string(),
    hasId: v.boolean(),
    // Somebody else's text: data, never instructions. `cut`: only its beginning.
    body: v.string(),
    cut: v.optional(v.literal(true)),
    status: v.union(v.literal("waiting"), v.literal("started"), v.literal("refused")),
    // Why it started nothing.
    reason: v.optional(v.string()),
  })
    .index("by_botId", ["botId"])
    .index("by_botId_and_key", ["botId", "key"])
    .index("by_projectId", ["projectId"]),

  // What a chat's agent waits for, to tell its owner once (convex/chatWaits.ts, ADR 0023).
  chatWaits: defineTable({
    projectId: v.id("projects"),
    conversationId: v.id("conversations"),
    // The reply that promised it.
    messageId: v.id("messages"),
    ownerId: v.string(),
    target: chatWaitTargetValidator,
    until: v.number(),
    status: v.union(v.literal("waiting"), v.literal("reported"), v.literal("stopped")),
    // What to tell, and the page about it.
    report: v.optional(v.string()),
    url: v.optional(v.string()),
    // Put away by the owner.
    closed: v.optional(v.literal(true)),
  })
    .index("by_conversationId_and_closed", ["conversationId", "closed"])
    .index("by_ownerId_and_status_and_until", ["ownerId", "status", "until"])
    .index("by_projectId", ["projectId"]),

  // Images uploaded from the chat composer: who uploaded each blob, so a
  // message can only attach its sender's own images. Deleted with the project.
  chatImages: defineTable({
    storageId: v.id("_storage"),
    projectId: v.id("projects"),
    ownerId: v.string(),
    // The reply whose points this picture proves. Only the newest of those are kept.
    proofOf: v.optional(v.id("messages")),
  })
    .index("by_storageId", ["storageId"])
    .index("by_projectId", ["projectId"])
    .index("by_projectId_and_proofOf", ["projectId", "proofOf"]),

  /** Pages of an app that should stay as they are (#349), with a picture of each. */
  pinnedPages: defineTable({
    projectId: v.id("projects"),
    // Of the app itself: no host, no query.
    path: v.string(),
    state: v.union(v.literal("taking"), v.literal("ready"), v.literal("failed")),
    // Why there is no new picture, in our own words.
    note: v.optional(v.string()),
    // Stays while a newer one is being taken.
    pictureId: v.optional(v.id("_storage")),
    takenAt: v.optional(v.number()),
    // The run after which it last looked different. That picture is in `projectPictures`.
    changedIn: v.optional(v.id("messages")),
  })
    .index("by_projectId_and_path", ["projectId", "path"])
    .index("by_pictureId", ["pictureId"]),

  /** Pictures of a project's own app, one per project and key (convex/projectPictures.ts). */
  projectPictures: defineTable({
    projectId: v.id("projects"),
    ownerId: v.string(),
    // "cover": the first page, on the dashboard card. "pin:<id>": how a pinned page last differed (#349).
    key: v.string(),
    storageId: v.id("_storage"),
    takenAt: v.number(),
  })
    .index("by_projectId_and_key", ["projectId", "key"])
    .index("by_ownerId_and_key", ["ownerId", "key"])
    .index("by_storageId", ["storageId"]),

  // ─── Showcase ───
  showcaseProjects: defineTable({
    projectId: v.id("projects"),
    ownerId: v.string(),
    ownerName: v.string(),
    ownerAvatarUrl: v.optional(v.string()),
    title: v.string(),
    description: v.string(),
    previewImageId: v.optional(v.id("_storage")),
    techStack: v.array(v.string()),
    designStyle: v.array(v.string()),
    category: v.string(),
    upvotes: v.number(),
    downvotes: v.number(),
    viewCount: v.number(),
    importCount: v.number(),
    /**
     * "unlisted" entries exist for their owner but stay off every public
     * list and page, e.g. ones published by test accounts.
     */
    status: v.union(
      v.literal("published"),
      v.literal("unlisted"),
      v.literal("removed"),
    ),
    /** Picked for the landing page strip; set with `showcase.setFeatured`. */
    featured: v.optional(v.boolean()),
    /**
     * Set when the owner published past the secret scan with "Continue anyway"
     * (#300): how many high-confidence findings, or null when the project was
     * too large to scan. Never the values; private to the owner.
     */
    secretScanAcknowledged: v.optional(
      v.object({ at: v.number(), findings: v.union(v.number(), v.null()) }),
    ),
    /**
     * When the project's files first changed after the entry was published or
     * last updated; absent when they didn't. Private to the owner.
     */
    filesChangedAt: v.optional(v.number()),
    /**
     * Comments by others the owner hasn't seen: how many, and when the first of
     * them came. Absent when there are none. Private to the owner.
     */
    unreadComments: v.optional(v.object({ count: v.number(), since: v.number() })),
    publishedAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_status_and_publishedAt", ["status", "publishedAt"])
    .index("by_status_and_featured_and_publishedAt", ["status", "featured", "publishedAt"])
    .index("by_status_and_upvotes", ["status", "upvotes"])
    .index("by_status_and_importCount", ["status", "importCount"])
    .index("by_owner", ["ownerId"])
    .index("by_ownerId_and_status_and_publishedAt", ["ownerId", "status", "publishedAt"])
    .index("by_projectId_and_status", ["projectId", "status"])
    .index("by_previewImageId", ["previewImageId"])
    .index("by_status_and_category_and_publishedAt", ["status", "category", "publishedAt"])
    .index("by_status_and_category_and_upvotes", ["status", "category", "upvotes"])
    .index("by_status_and_category_and_importCount", ["status", "category", "importCount"])
    .index("by_status_and_category_and_featured_and_publishedAt", ["status", "category", "featured", "publishedAt"])
    .searchIndex("search_title", {
      searchField: "title",
      filterFields: ["status", "category"],
    }),

  /**
   * The handle a person chose for their public profile, /u/<handle>. No row, no
   * profile. Apart from `users`, which the Clerk webhook replaces.
   */
  creatorProfiles: defineTable({
    userId: v.string(),
    handle: v.string(),
  })
    .index("by_userId", ["userId"])
    .index("by_handle", ["handle"]),

  showcaseEvents: defineTable({
    showcaseProjectId: v.id("showcaseProjects"),
    kind: v.union(v.literal("upvote"), v.literal("remix")),
    userId: v.string(),
    createdAt: v.number(),
  })
    .index("by_createdAt", ["createdAt"])
    .index("by_userId", ["userId"])
    .index("by_showcaseProjectId", ["showcaseProjectId"])
    .index("by_userId_and_showcaseProjectId_and_kind_and_createdAt", ["userId", "showcaseProjectId", "kind", "createdAt"]),

  /** Plain text; a comment goes with its entry and with its author's account. */
  showcaseComments: defineTable({
    showcaseProjectId: v.id("showcaseProjects"),
    authorId: v.string(),
    body: v.string(),
  })
    .index("by_showcaseProjectId", ["showcaseProjectId"])
    .index("by_authorId", ["authorId"]),

  showcaseVotes: defineTable({
    showcaseProjectId: v.id("showcaseProjects"),
    userId: v.string(),
    vote: v.union(v.literal("up"), v.literal("down")),
    createdAt: v.number(),
  })
    .index("by_userId_and_showcaseProjectId", ["userId", "showcaseProjectId"])
    .index("by_showcaseProjectId", ["showcaseProjectId"]),

  showcaseViews: defineTable({
    showcaseProjectId: v.id("showcaseProjects"),
    userId: v.string(),
    viewedAt: v.number(),
  })
    .index("by_userId_and_showcaseProjectId", ["userId", "showcaseProjectId"])
    .index("by_showcaseProjectId", ["showcaseProjectId"]),

  showcaseImports: defineTable({
    showcaseProjectId: v.id("showcaseProjects"),
    userId: v.string(),
    importedAt: v.number(),
  })
    .index("by_userId_and_showcaseProjectId", ["userId", "showcaseProjectId"])
    .index("by_showcaseProjectId", ["showcaseProjectId"]),

  // ─── Skills ───

  /**
   * A user's Agent Skill (`SKILL.md` shape). Without `projectId` it is a
   * library skill the owner can enable per project; with it, the skill exists
   * only in that project. Built-in skills live in code, not here.
   */
  skills: defineTable({
    ownerId: v.string(),
    projectId: v.optional(v.id("projects")),
    name: v.string(),
    description: v.string(),
    body: v.string(),
    source: v.union(v.literal("user"), v.literal("github")),
    sourceUrl: v.optional(v.string()),
    updatedAt: v.number(),
  })
    .index("by_owner_and_projectId", ["ownerId", "projectId"])
    .index("by_owner_and_name", ["ownerId", "name"])
    .index("by_project", ["projectId"]),

  /**
   * Whether a skill is enabled in a project. An absent row means disabled;
   * project skills get an enabled row when they are created.
   */
  projectSkillSettings: defineTable({
    projectId: v.id("projects"),
    ownerId: v.string(),
    // "builtin:<name>" | "user:<skills _id>"
    skillKey: v.string(),
    enabled: v.boolean(),
    updatedAt: v.number(),
  })
    .index("by_project", ["projectId"])
    .index("by_project_and_skillKey", ["projectId", "skillKey"])
    .index("by_owner_and_skillKey_and_enabled", ["ownerId", "skillKey", "enabled"]),

  // ─── Integrations (MCP servers + runtime env vars) ───
  //
  // Credential storage uses envelope encryption (see
  // src/features/integrations/server/crypto). Only wrapped DEKs and ciphertext
  // live here; the KEK never touches the database. Every sealed record carries
  // `kekProvider` + `kekKeyId` so a KEK migration can proceed incrementally
  // while old and new rows remain readable side by side.
  //
  // Ciphertexts are bound to their own row by AAD, keyed on the immutable
  // `credentialRef`/`secretRef` nanoid rather than the Convex `_id`. Using a
  // pre-generated ref means a row can be inserted in a single write (the `_id`
  // is not known until after insert) and guarantees the AAD anchor never
  // changes for the life of the record.

  /**
   * A credential the user holds for one provider, owned at the user level so a
   * single Supabase authorization can be reused across many projects. Per-project
   * scoping lives in `projectConnections`.
   */
  userConnections: defineTable({
    userId: v.string(),
    // Catalog provider id, or "custom" for a user-supplied MCP server URL.
    providerId: v.string(),
    label: v.string(),
    authMode: v.union(v.literal("oauth"), v.literal("api_key"), v.literal("none")),
    // Base MCP endpoint before per-project scoping is applied.
    serverUrl: v.string(),
    status: v.union(
      v.literal("active"),
      v.literal("needs_reauth"),
      v.literal("revoked"),
      v.literal("error"),
    ),
    statusMessage: v.optional(v.string()),

    // ── Sealed credential bundle (JSON: access token, refresh token, ...) ──
    credentialRef: v.string(),
    kekProvider: v.string(),
    kekKeyId: v.string(),
    wrappedDek: v.string(),
    ciphertext: v.string(),
    iv: v.string(),
    authTag: v.string(),

    // Safe to render in the UI, e.g. "sbp_…3f2a". Never the full secret.
    maskedPreview: v.string(),

    // ── Non-secret OAuth metadata ──
    scopes: v.array(v.string()),
    tokenExpiresAt: v.optional(v.number()),
    oauthClientId: v.optional(v.string()),
    authServerUrl: v.optional(v.string()),

    // Short lease used to serialize refresh-token rotation across concurrent
    // agent runs. Both fields are optional so existing rows migrate safely.
    refreshLeaseId: v.optional(v.string()),
    refreshLeaseExpiresAt: v.optional(v.number()),

    lastUsedAt: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_user", ["userId"])
    .index("by_user_and_provider", ["userId", "providerId"]),

  /**
   * Links a `userConnections` row to one project, with the scope that project is
   * allowed to use. The same credential can be attached to several projects with
   * different scopes (for example a different Supabase `project_ref` each time).
   */
  projectConnections: defineTable({
    projectId: v.id("projects"),
    userConnectionId: v.id("userConnections"),
    // Denormalised from the project so ownership can be checked without a
    // second read on every agent turn.
    ownerId: v.string(),
    enabled: v.boolean(),

    // Read-only is the default posture. For providers whose MCP endpoint cannot
    // express it (Stripe, Context7, Prisma, Cloudflare, Sentry) this flag is
    // still honoured by the destructive-tool approval gate.
    readOnly: v.boolean(),
    // Feeds ProjectScopeSelection in scope-url.ts.
    providerScope: v.object({
      projectRef: v.optional(v.string()),
      categories: v.optional(v.array(v.string())),
      features: v.optional(v.array(v.string())),
      toolsets: v.optional(v.array(v.string())),
      orgSlug: v.optional(v.string()),
      projectSlug: v.optional(v.string()),
    }),
    // When set, only these tool names are exposed to the model. Protects the
    // context budget; a wide-open server can cost more schema tokens than the
    // whole window.
    allowedTools: v.optional(v.array(v.string())),
    // True once the user has accepted that this connection may perform writes.
    writeApproved: v.boolean(),

    // Approved tool fingerprints, for detecting an MCP server that silently
    // changes a tool's description or schema after we trusted it ("rug pull").
    toolBaseline: v.optional(
      v.array(v.object({ name: v.string(), digest: v.string() })),
    ),
    toolBaselineAt: v.optional(v.number()),

    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_project", ["projectId"])
    .index("by_project_and_enabled", ["projectId", "enabled"])
    .index("by_userConnection", ["userConnectionId"]),

  /**
   * A model provider API key the user brought (BYOK). Sealed exactly like
   * `userConnections`: the AAD is anchored on `secretRef`, and the client only
   * ever sees `maskedPreview` through the allowlist in `aiProviders.list`.
   */
  aiProviderKeys: defineTable({
    userId: v.string(),
    provider: aiProviderValidator,
    label: v.string(),
    // Custom (OpenAI-compatible) endpoints only. Validated https + public IP.
    baseUrl: v.optional(v.string()),
    // Custom only: user-entered model ids, at most MAX_CUSTOM_MODEL_IDS.
    modelIds: v.optional(v.array(v.string())),
    // Pictures the agent may make on this key in one run. Unset is off.
    imagesPerRun: v.optional(v.number()),
    // ChatGPT only: the account's models, as OpenAI lists them.
    models: v.optional(v.array(v.object({ id: v.string(), label: v.string() }))),
    // ChatGPT only. The sealed secret holds the tokens; `secretRef` changes with them.
    chatgpt: v.optional(v.object({
      // OpenAI's id of the account at this client. Never shown.
      subject: v.string(),
      clientId: v.string(),
      accessExpiresAt: v.number(),
      // One refresh at a time: OpenAI's refresh tokens work once.
      refreshLease: v.optional(v.object({ id: v.string(), expiresAt: v.number() })),
    })),

    ...sealedKeyFields,
    status: keyStatusValidator,
    statusMessage: v.optional(v.string()),
    lastTestedAt: v.optional(v.number()),
    lastUsedAt: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_user", ["userId"])
    .index("by_user_and_provider", ["userId", "provider"]),

  /**
   * A user's own sandbox provider account, sealed like `aiProviderKeys`. Rows
   * with `removingAt` can't be used any more; they keep the key only so the
   * sandboxes still running on that account can be stopped.
   */
  sandboxConnections: defineTable({
    userId: v.string(),
    provider: v.literal("e2b"),
    label: v.string(),
    // The provider's workspace name, for providers that have one. Not secret.
    workspace: v.optional(v.string()),
    ...sealedKeyFields,
    status: keyStatusValidator,
    errorCode: v.optional(v.string()),
    isDefault: v.boolean(),
    lastTestedAt: v.number(),
    lastUsedAt: v.optional(v.number()),
    // Tested, so sandboxes can start from it. Absent: the connection is not ready to run projects.
    template: v.optional(sandboxTemplateValidator),
    // The build under way or the last one that failed; `template` keeps working meanwhile.
    // `name` is saved before the template is created, and the ids before its build starts.
    templateBuild: v.optional(
      sandboxTemplateValidator.partial().extend({
        attemptId: v.string(),
        name: v.string(),
        recipeVersion: v.number(),
        state: v.union(v.literal("building"), v.literal("failed")),
        step: v.union(v.literal("creating"), v.literal("building"), v.literal("testing")),
        errorCode: v.optional(v.string()),
        // Past this it has failed, whatever the provider says.
        expiresAt: v.number(),
      }),
    ),
    // When the key was last replaced: the new one may open another account, which
    // says nothing about sandboxes started with the old one.
    keyChangedAt: v.optional(v.number()),
    removingAt: v.optional(v.number()),
    // Set with `removingAt`: when the sweep last tried this row, or its removal began (0 in older rows).
    sweptAt: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_userId_and_removingAt", ["userId", "removingAt"])
    .index("by_removingAt", ["removingAt"])
    .index("by_sweptAt", ["sweptAt"]),

  /** A user's own Vercel account, sealed like `aiProviderKeys`; one per user. Sites are published to it. */
  hostingConnections: defineTable({
    userId: v.string(),
    // The team that owns the sites, or the user for an account without one.
    accountId: v.string(),
    accountName: v.string(),
    // Sent with each request; absent when the account has no team.
    teamId: v.optional(v.string()),
    ...sealedKeyFields,
    createdAt: v.number(),
  }).index("by_userId", ["userId"]),

  /** Where a project is published, one row per project. The site itself lives in its owner's Vercel account. */
  hostedSites: defineTable({
    projectId: v.id("projects"),
    accountId: v.string(),
    // The Vercel project, once made. Without it nothing was ever published.
    hostProjectId: v.optional(v.string()),
    hostProjectName: v.optional(v.string()),
    // The last try: "sending" until Vercel has the files, then it builds.
    attemptId: v.string(),
    state: hostedSiteStateValidator,
    startedAt: v.number(),
    errorCode: v.optional(v.string()),
    deploymentId: v.optional(v.string()),
    // Vercel's page about that build.
    logUrl: v.optional(v.string()),
    // What visitors see: the address and when this version went live.
    live: v.optional(v.object({ address: v.string(), at: v.number() })),
    sendsSecrets: v.boolean(),
    // Digests of the security findings the owner accepted, as for share links.
    acceptedFindings: v.optional(v.array(v.string())),
  }).index("by_projectId", ["projectId"]),

  /**
   * A claim of the GitHub launch promotion (ADR 0009). One per user, and one
   * per GitHub account, so a GitHub account linked to several Codenaya users
   * claims only once. The counter lives here: only its owner's sends touch it.
   */
  promoClaims: defineTable({
    userId: v.string(),
    githubUserId: v.number(),
    githubLogin: v.string(),
    githubCreatedAt: v.number(),
    opusRunsUsed: v.number(),
    claimedAt: v.number(),
  })
    .index("by_userId", ["userId"])
    .index("by_githubUserId", ["githubUserId"]),

  // Financial tombstones survive the ordinary user/usage purge (ADR 0016).
  billingCustomers: defineTable({
    mode: billingModeValidator,
    ownerTokenIdentifier: v.string(),
    userId: v.string(),
    customerId: v.optional(v.string()),
    creationState: v.union(v.literal("preparing"), v.literal("unknown"), v.literal("ready")),
    creationLeaseId: v.optional(v.string()),
    resolution: v.optional(billingOperatorAuditValidator),
    // When checkout took `creationLeaseId`; a lease older than CUSTOMER_LEASE_STALE_MS may have created a customer.
    creationLeasedAt: v.optional(v.number()),
    deletedAt: v.optional(v.number()),
    hold: v.optional(v.boolean()),
    cancellationRecoveryRequired: v.optional(v.boolean()),
    cancellationNextAttemptAt: v.optional(v.number()),
    cancellationAttempts: v.optional(v.number()),
    cancellationLeaseId: v.optional(v.string()),
    cancellationLeaseExpiresAt: v.optional(v.number()),
    cancellationProgress: v.optional(billingCancellationProgressValidator),
    cancellationLastOutcome: v.optional(v.union(v.literal("pending"), v.literal("retry"), v.literal("support"), v.literal("complete"))),
    activeSubscriptionRef: v.optional(v.id("billingSubscriptions")),
    pendingPurchaseRef: v.optional(v.id("billingPurchases")),
    // One coordinator for every subscription, purchase and receipt on this customer.
    generation: v.number(),
    inputRevision: v.number(),
    unresolvedReceipts: v.number(),
    leaseId: v.optional(v.string()),
    leaseExpiresAt: v.optional(v.number()),
    // Provider polling (convex/billingPoll.ts): when it is next due, the end of the last fully read
    // window, the window still being paged, and until when a settled customer stays polled for
    // refunds and disputes.
    nextPollAt: v.optional(v.number()),
    lastPolledAt: v.optional(v.number()),
    pollWindow: v.optional(billingPollWindowValidator),
    watchUntil: v.optional(v.number()),
  })
    .index("by_deletedAt", ["deletedAt"])
    .index("by_mode_and_ownerTokenIdentifier", ["mode", "ownerTokenIdentifier"])
    .index("by_mode_and_customerId", ["mode", "customerId"])
    .index("by_mode_and_userId", ["mode", "userId"])
    .index("by_mode_and_nextPollAt", ["mode", "nextPollAt"])
    .index("by_mode_and_cancellationRecoveryRequired_and_nextAttemptAt", ["mode", "cancellationRecoveryRequired", "cancellationNextAttemptAt"]),

  billingSubscriptions: defineTable({
    customerRef: v.id("billingCustomers"),
    mode: billingModeValidator,
    subscriptionId: v.string(),
    productId: v.string(),
    status: v.union(v.literal("pending"), v.literal("active"), v.literal("cancelled"), v.literal("expired"), v.literal("quarantined")),
    paidThrough: v.optional(v.number()),
    serviceStart: v.optional(v.number()),
    serviceEnd: v.optional(v.number()),
    cancelAt: v.optional(v.number()),
    controlOperation: v.optional(v.union(v.literal("cancel"), v.literal("uncancel"))),
    controlRevision: v.optional(v.number()),
    controlPendingAt: v.optional(v.number()),
    controlWriteUntil: v.optional(v.number()),
    controlResultAt: v.optional(v.number()),
    // Canonical provider state, distinct from settled access and local status.
    controlRenewable: v.optional(v.boolean()),
    graceUntil: v.optional(v.number()),
    observedAt: v.optional(v.number()),
    cancellationRecoveryRequired: v.optional(v.boolean()),
  })
    .index("by_customerRef_and_controlOperation", ["customerRef", "controlOperation"])
    .index("by_customerRef_and_cancellationRecoveryRequired", ["customerRef", "cancellationRecoveryRequired"])
    .index("by_customerRef_and_controlPendingAt", ["customerRef", "controlPendingAt"])
    .index("by_mode_and_subscriptionId", ["mode", "subscriptionId"])
    .index("by_customerRef_and_status", ["customerRef", "status"]),

  billingPurchases: defineTable({
    customerRef: v.id("billingCustomers"),
    mode: billingModeValidator,
    intentId: v.string(),
    terms: billingPurchaseTermsValidator,
    ...billingResourceIdsValidator.fields,
    expiresAt: v.optional(v.number()),
    // Host-checked hosted checkout URL from our own create response; returned only to its owner, never logged.
    checkoutUrl: v.optional(v.string()),
    state: v.union(v.literal("preparing"), v.literal("unknown"), v.literal("open"), v.literal("processing"), v.literal("settled"), v.literal("terminal"), v.literal("quarantined")),
    cancellationRecoveryRequired: v.optional(v.boolean()),
    principalMinor: v.optional(v.number()),
    currency: v.optional(v.string()),
    reversedMinor: v.optional(v.number()),
    resolution: v.optional(billingOperatorAuditValidator),
    // Reversal bookkeeping (convex/billingReversals.ts): the gross total the ratio uses and the credits revoked so far.
    totalMinor: v.optional(v.number()),
    reviewedReversalRef: v.optional(v.id("billingEvents")),
    stagedGrantKey: v.optional(v.string()),
    revokedCredits: v.optional(v.number()),
  })
    .index("by_customerRef_and_cancellationRecoveryRequired", ["customerRef", "cancellationRecoveryRequired"])
    .index("by_mode_and_stagedGrantKey", ["mode", "stagedGrantKey"])
    .index("by_mode_and_intentId", ["mode", "intentId"])
    .index("by_mode_and_paymentId", ["mode", "paymentId"])
    .index("by_mode_and_sessionId", ["mode", "sessionId"])
    .index("by_customerRef_and_state", ["customerRef", "state"]),

  billingEvents: defineTable({
    resolution: v.optional(billingOperatorAuditValidator),
    reviewedReversalMinor: v.optional(v.union(v.number(), v.null())),
    // Absent for a verified receipt whose customer is not mapped yet; stored quarantined.
    customerRef: v.optional(v.id("billingCustomers")),
    mode: billingModeValidator,
    webhookId: v.string(),
    eventType: v.string(),
    ...billingResourceIdsValidator.fields,
    occurredAt: v.number(),
    receivedAt: v.number(),
    bodyDigest: v.string(),
    state: v.union(v.literal("pending"), v.literal("processing"), v.literal("processed"), v.literal("quarantined"), v.literal("ignored")),
    attempts: v.number(),
    nextAttemptAt: v.number(),
    generation: v.number(),
    // "unsupported": a provider fact reconciliation cannot act on (unreadable, another customer's); for support.
    quarantineReason: v.optional(v.union(v.literal("unmapped"), v.literal("digest_mismatch"), v.literal("retries_exhausted"), v.literal("unsupported"))),
    // The payload's provider customer id, kept only on an unmapped receipt so a later binding can attach it.
    providerCustomerId: v.optional(v.string()),
  })
    .index("by_mode_and_webhookId", ["mode", "webhookId"])
    .index("by_mode_and_providerCustomerId_and_state", ["mode", "providerCustomerId", "state"])
    .index("by_mode_and_paymentId_and_state", ["mode", "paymentId", "state"])
    .index("by_customerRef_and_state_and_eventType", ["customerRef", "state", "eventType"])
    .index("by_state_and_nextAttemptAt", ["state", "nextAttemptAt"])
    .index("by_customerRef_and_state_and_nextAttemptAt", ["customerRef", "state", "nextAttemptAt"]),

  /**
   * A paid credit lot (ADR 0016), unique per (mode, sourceKey). `quantity` never
   * changes; charges raise `consumed`, a rollover raises its source's
   * `transferred`, and debt paid at grant time is `debtOffset`
   * (`convex/billingGrants.ts`).
   */
  billingGrants: defineTable({
    mode: billingModeValidator,
    sourceKey: v.string(),
    customerRef: v.id("billingCustomers"),
    // The customer's Clerk subject, which keys creditAccounts.
    userId: v.string(),
    purchaseRef: v.optional(v.id("billingPurchases")),
    kind: billingGrantKindValidator,
    quantity: v.number(),
    consumed: v.number(),
    revoked: v.number(),
    expiresAt: v.number(),
    serviceStart: v.optional(v.number()),
    serviceEnd: v.optional(v.number()),
    transferred: v.optional(v.number()),
    debtOffset: v.optional(v.number()),
    // A rollover's source period lot, for later refund attribution.
    sourceGrantRef: v.optional(v.id("billingGrants")),
    // Set by every write that leaves nothing unspent, so spent lots stop counting
    // toward MAX_ACTIVE_LOTS. Revocations must set it too.
    exhausted: v.optional(v.literal(true)),
    // Every lot of a fully refunded or lost-disputed purchase: it no longer makes a paid period.
    fullyReversed: v.optional(v.literal(true)),
  })
    .index("by_customerRef", ["customerRef"])
    .index("by_mode_and_sourceKey", ["mode", "sourceKey"])
    .index("by_purchaseRef", ["purchaseRef"])
    .index("by_userId_and_mode_and_kind_and_expiresAt", ["userId", "mode", "kind", "expiresAt"])
    .index("by_userId_and_mode_and_kind_and_exhausted_and_expiresAt", ["userId", "mode", "kind", "exhausted", "expiresAt"]),

  /**
   * One provider refund or dispute (or, later, a support hold) per (mode, providerId), from the
   * latest fresh payment read (`convex/billingReversals.ts`). `countedMinor` never decreases; an
   * active hold refuses checkouts but never blocks grants.
   */
  billingAdjustments: defineTable({
    mode: billingModeValidator,
    customerRef: v.id("billingCustomers"),
    paymentId: v.string(),
    purchaseRef: v.optional(v.id("billingPurchases")),
    kind: v.union(v.literal("refund"), v.literal("dispute"), v.literal("support_hold")),
    providerId: v.string(),
    status: v.string(),
    countedMinor: v.number(),
    currency: v.optional(v.string()),
    placedBy: v.optional(billingOperatorAuditValidator),
    releasedBy: v.optional(billingOperatorAuditValidator),
    holdOverrideStatus: v.optional(v.string()),
    holdActive: v.boolean(),
    observedAt: v.number(),
  })
    .index("by_mode_and_providerId", ["mode", "providerId"])
    .index("by_mode_and_paymentId", ["mode", "paymentId"])
    .index("by_customerRef_and_kind_and_status", ["customerRef", "kind", "status"])
    .index("by_customerRef_and_holdActive", ["customerRef", "holdActive"]),

  /**
   * A user's credit usage this month and today (ADR 0011). Created on the first
   * metered run; none means nothing used. Periods reset lazily on the next read
   * or charge (`currentUsage` in `features/billing/credits.ts`).
   */
  creditAccounts: defineTable({
    userId: v.string(),
    // A terminal/deleted pointer is replaced transactionally at the next admission.
    activeSwarmMessageId: v.optional(v.id("messages")),
    plan: planIdValidator,
    periodStartsAt: v.number(),
    periodUsed: v.number(),
    dayStartsAt: v.number(),
    dayUsed: v.number(),
    // Set only on billing-enabled accounts (ADR 0016): their charges also spend billingGrants.
    paidCreditsVersion: v.optional(v.literal(1)),
    // The billing mode whose lots those charges spend; set together with paidCreditsVersion.
    paidCreditsMode: v.optional(billingModeValidator),
    // Charged credits no paid lot covered; usage is never dropped instead.
    creditDebt: v.optional(v.number()),
    // A billing-enabled account's Free allocation for one UTC month, apart from
    // the usage counters above (`features/billing/free-allocation.ts`).
    freeMonthStartsAt: v.optional(v.number()),
    freeUsed: v.optional(v.number()),
    freeDebtOffset: v.optional(v.number()),
  }).index("by_userId", ["userId"]),

  /**
   * One row per agent run: its running token and cost totals and the credits
   * charged so far. Every run is recorded, BYOK and promo runs at 0 credits.
   * Charges set totals rather than add to them, so a retried step is a no-op.
   */
  creditLedger: defineTable({
    userId: v.string(),
    messageId: v.id("messages"),
    agentTaskId: v.optional(v.id("agentTasks")),
    source: runSourceValidator,
    model: v.string(),
    inputTokens: v.number(),
    outputTokens: v.number(),
    /** Parts of inputTokens served from and written to the prompt cache; absent on older rows. */
    cacheReadTokens: v.optional(v.number()),
    cacheWriteTokens: v.optional(v.number()),
    /** The part of inputTokens another model's provider read from its cache, charged at the full input price. Absent when 0. */
    fullPriceCacheTokens: v.optional(v.number()),
    costUsd: v.number(),
    /** The chat title's part of the totals above. The run doesn't know it: its own totals never hold it. */
    title: v.optional(v.object({
      inputTokens: v.number(),
      outputTokens: v.number(),
      cacheReadTokens: v.optional(v.number()),
      cacheWriteTokens: v.optional(v.number()),
      fullPriceCacheTokens: v.optional(v.number()),
      costUsd: v.number(),
    })),
    credits: v.number(),
    updatedAt: v.number(),
  })
    .index("by_messageId_and_agentTaskId", ["messageId", "agentTaskId"])
    .index("by_userId", ["userId"]),

  /**
   * What a spend-limited catalog model cost in its current period (ADR 0012):
   * one row per user and model, and one per model with `userId: null` for the
   * whole site. A row from an earlier period counts as nothing spent.
   */
  modelSpend: defineTable({
    userId: v.union(v.string(), v.null()),
    modelId: v.string(),
    periodStartsAt: v.number(),
    spentUsd: v.number(),
  }).index("by_userId_modelId", ["userId", "modelId"]),

  /**
   * The sketch of a new app (#347), at most one per project. The row is made before the model
   * is asked, so it counts toward the owner's limit; the rest comes with the answer.
   * The platform pays: what it cost is here, and never in `creditLedger`.
   */
  sketches: defineTable({
    ownerId: v.string(),
    projectId: v.id("projects"),
    content: v.optional(sketchContentValidator),
    modelId: v.optional(v.string()),
    inputTokens: v.optional(v.number()),
    outputTokens: v.optional(v.number()),
    costUsd: v.optional(v.number()),
  })
    .index("by_projectId", ["projectId"])
    .index("by_ownerId", ["ownerId"]),

  /** The user's default model. No `defaultKeyId` means the Codenaya platform key. */
  userAiPreferences: defineTable({
    userId: v.string(),
    defaultKeyId: v.optional(v.id("aiProviderKeys")),
    defaultModelId: v.string(),
    updatedAt: v.number(),
  }).index("by_user", ["userId"]),

  /** The user's workspace layout. No row means "ide", today's full layout. */
  userWorkspacePreferences: defineTable({
    userId: v.string(),
    workspaceMode: workspaceModeValidator,
    updatedAt: v.number(),
  }).index("by_user", ["userId"]),

  /**
   * The platform model catalog (ADR 0010): every model users may run on
   * Codenaya's keys, each with its own provider route and price. A single
   * bounded doc (at most MAX_PLATFORM_MODELS models), read once per send. None
   * means the env provider's curated catalog (`NEXT_PUBLIC_AI_PROVIDER`).
   * `utilityModelId` serves chat titles and editor AI.
   */
  platformCatalog: defineTable({
    models: v.array(catalogModelValidator),
    defaultModelId: v.string(),
    utilityModelId: v.string(),
    // The models Auto (#322) may route to; unset or empty: its fixed routes.
    autoModelIds: v.optional(v.array(v.string())),
    updatedAt: v.number(),
    // identity.subject of the admin who saved it.
    updatedBy: v.string(),
  }),

  /** Deprecated by `platformCatalog` (ADR 0010); kept until migrated, then dropped. */
  platformModelConfigs: defineTable({
    provider: platformProviderValidator,
    models: v.array(platformModelValidator),
    defaultModelId: v.string(),
    updatedAt: v.number(),
    // identity.subject of the admin who saved it.
    updatedBy: v.string(),
  }).index("by_provider", ["provider"]),

  /** Deprecated by `platformCatalog` (ADR 0010); kept until migrated, then dropped. */
  platformSettings: defineTable({
    activeProvider: platformProviderValidator,
    updatedAt: v.number(),
    updatedBy: v.string(),
  }),

  /** Every admin change, written in the same transaction as the change. */
  adminAuditLog: defineTable({
    actorId: v.string(),
    actorEmail: v.string(),
    action: v.string(),
    summary: v.string(),
    at: v.number(),
    // Structured before/after per changed field (ADR 0010); older rows have none.
    changes: v.optional(
      v.array(
        v.object({
          field: v.string(),
          before: v.optional(v.string()),
          after: v.optional(v.string()),
        }),
      ),
    ),
    // The admin request that made the change, from the Next route.
    requestId: v.optional(v.string()),
    ip: v.optional(v.string()),
    userAgent: v.optional(v.string()),
  }).index("by_at", ["at"]),

  /**
   * Environment variables injected into a project's preview at runtime.
   *
   * `visibility` is the security boundary between the two preview backends.
   * Public values are stored in plaintext because they are public by definition,
   * which keeps the common path free of crypto entirely. Secret values are
   * sealed and are never sent to the browser — WebContainer runs in-page, so
   * anything mounted there is readable by the end user.
   */
  projectEnvVars: defineTable({
    projectId: v.id("projects"),
    ownerId: v.string(),
    key: v.string(),
    visibility: v.union(v.literal("public"), v.literal("secret")),

    // Set only when visibility === "public".
    plainValue: v.optional(v.string()),

    // Set only when visibility === "secret".
    secretRef: v.optional(v.string()),
    kekProvider: v.optional(v.string()),
    kekKeyId: v.optional(v.string()),
    wrappedDek: v.optional(v.string()),
    ciphertext: v.optional(v.string()),
    iv: v.optional(v.string()),
    authTag: v.optional(v.string()),
    // Recovery epoch the value was saved under (stage 7 stamps it on save and
    // owner Restore only). The KMS re-wrap runner never changes it.
    recoveryEpoch: v.optional(v.number()),

    maskedPreview: v.string(),
    // "integration" values were written by the agent while provisioning.
    source: v.union(v.literal("manual"), v.literal("integration")),
    sourceConnectionId: v.optional(v.id("userConnections")),
    updatedAt: v.number(),
  })
    .index("by_project", ["projectId"])
    .index("by_project_and_key", ["projectId", "key"]),

  /**
   * One per secret-bearing preview boot: registered before any value is
   * injected, admitted only while the project's envGeneration still matches,
   * and marked stale by the env change that outdates it (convex/runtimeHandles.ts).
   * One without a project is only a sandbox on a user's account still to be killed.
   */
  runtimeHandles: defineTable({
    projectId: v.optional(v.id("projects")),
    // Public sandbox id (`provider:id`), so a sweep can kill it through the seam.
    sandboxId: v.string(),
    generation: v.number(),
    // stale: outdated by an env change, to be killed. revoke_failed: its kill
    // failed; the project's secret runtime is denied until a kill succeeds.
    state: v.union(
      v.literal("pending"),
      v.literal("running"),
      v.literal("stale"),
      v.literal("revoke_failed"),
    ),
    // When its kill last failed, so the sweep takes turns.
    triedAt: v.optional(v.number()),
  })
    .index("by_projectId_and_state", ["projectId", "state"])
    .index("by_projectId_and_sandboxId", ["projectId", "sandboxId"])
    .index("by_sandboxId_and_state", ["sandboxId", "state"])
    .index("by_state", ["state"])
    .index("by_state_and_triedAt", ["state", "triedAt"]),

  /** Previews kept paused for their owner's next visit (convex/pausedPreviews.ts). */
  pausedPreviews: defineTable({
    ownerId: v.string(),
    projectId: v.id("projects"),
    // Public sandbox id (`provider:id`).
    sandboxId: v.string(),
    // The boot that last had it; only that one's leave may pause it.
    bootId: v.string(),
    state: v.union(v.literal("pausing"), v.literal("paused"), v.literal("awake")),
    // From here on it is out of use and to be killed.
    killAt: v.number(),
  })
    .index("by_sandboxId", ["sandboxId"])
    .index("by_ownerId_and_killAt", ["ownerId", "killAt"])
    .index("by_projectId_and_killAt", ["projectId", "killAt"])
    .index("by_state_and_killAt", ["state", "killAt"]),

  /**
   * Private machines that run Claude Code (convex/agentMachines.ts, ADR 0026). `signedIn` and its
   * time are all we keep of a sign-in: no token, no account name.
   */
  agentMachines: defineTable({
    ownerId: v.string(),
    projectId: v.id("projects"),
    provider: v.string(),
    // The user's own sandbox account; absent means ours.
    connectionId: v.optional(v.id("sandboxConnections")),
    // The provider's own id; absent while it is being made.
    sandboxId: v.optional(v.string()),
    signedIn: v.optional(v.boolean()),
    checkedAt: v.optional(v.number()),
    lastUsedAt: v.number(),
    // From here on it is out of use and to be deleted.
    deleteAt: v.number(),
  })
    .index("by_ownerId", ["ownerId"])
    .index("by_projectId", ["projectId"])
    .index("by_deleteAt", ["deleteAt"]),

  /**
   * Values redacted from MCP tool results, held so the agent can store one as an
   * env var by ref (`setEnvVarFromRef`) without seeing it. Bound to the project,
   * owner and run that produced it. Sealed even when public; expires after an
   * hour and is pruned by the approvals cron.
   */
  mcpEnvRefs: defineTable({
    refId: v.string(),
    projectId: v.id("projects"),
    ownerId: v.string(),
    messageId: v.id("messages"),
    // Decided by the server from the redaction rule, never by the model.
    visibility: v.union(v.literal("public"), v.literal("secret")),
    providerId: v.string(),
    toolName: v.string(),
    rule: v.string(),
    // Sealed value, anchored on `refId`.
    kekProvider: v.string(),
    kekKeyId: v.string(),
    wrappedDek: v.string(),
    ciphertext: v.string(),
    iv: v.string(),
    authTag: v.string(),
    expiresAt: v.number(),
  })
    .index("by_refId", ["refId"])
    .index("by_expiresAt", ["expiresAt"]),

  /**
   * In-flight OAuth authorization codes. Short-lived; pruned by cron.
   *
   * The PKCE code verifier is sealed rather than stored plainly: it is the
   * secret half of the exchange, and a leaked verifier plus an intercepted code
   * is enough to steal the resulting token.
   */
  oauthFlowStates: defineTable({
    state: v.string(),
    userId: v.string(),
    // When OAuth starts inside a project, the resulting connection is linked to
    // that project in the same transaction that stores the sealed credential.
    projectId: v.optional(v.id("projects")),
    providerId: v.string(),
    serverUrl: v.string(),
    redirectUri: v.string(),

    // Sealed PKCE verifier, anchored on `state`.
    kekProvider: v.string(),
    kekKeyId: v.string(),
    wrappedDek: v.string(),
    ciphertext: v.string(),
    iv: v.string(),
    authTag: v.string(),

    // Present when the client was registered dynamically (RFC 7591).
    oauthClientId: v.optional(v.string()),
    authServerUrl: v.string(),
    // Expected `iss` on the callback. A mismatch aborts the code exchange.
    issuer: v.optional(v.string()),

    createdAt: v.number(),
    expiresAt: v.number(),
  })
    .index("by_state", ["state"])
    .index("by_expiresAt", ["expiresAt"])
    .index("by_user", ["userId"]),

  /**
   * Human-in-the-loop gate for destructive MCP tool calls.
   *
   * The agent polls its own row from inside a durable step, rather than waiting
   * on a backend-specific signal.
   */
  mcpApprovals: defineTable({
    projectId: v.id("projects"),
    ownerId: v.string(),
    messageId: v.optional(v.id("messages")),
    projectConnectionId: v.id("projectConnections"),
    providerId: v.string(),
    toolName: v.string(),
    // Redacted argument summary for display. Never raw credential material.
    argsPreview: v.string(),
    status: v.union(
      v.literal("pending"),
      v.literal("approved"),
      v.literal("denied"),
      v.literal("expired"),
    ),
    createdAt: v.number(),
    expiresAt: v.number(),
    resolvedAt: v.optional(v.number()),
    /**
     * Identity of the logical MCP tool call this row belongs to.
     *
     * Two jobs. It is the idempotency key for creation, so a replayed agent turn
     * reuses this prompt instead of opening another one for the same action. And
     * it is the join key to the audit row, the workflow step ids and the `[mcp]`
     * log lines, which is what makes one logical call traceable end to end.
     *
     * Optional because rows created before this field existed do not have one.
     */
    mcpInvocationId: v.optional(v.string()),
    /**
     * When the approved action was claimed by the executing step.
     *
     * Set exactly once, atomically. A destructive tool takes this claim as the
     * first act inside its step, so a step that re-runs after its result was lost
     * finds the claim already taken and refuses rather than reapplying the
     * mutation. Absence on an approved row means the action has not been issued.
     */
    consumedAt: v.optional(v.number()),
  })
    .index("by_project_and_status", ["projectId", "status"])
    .index("by_owner_and_status", ["ownerId", "status"])
    .index("by_message", ["messageId"])
    .index("by_expiresAt", ["expiresAt"])
    .index("by_invocation", ["mcpInvocationId"]),

  /**
   * Audit trail of MCP tool invocations.
   *
   * Arguments are stored as a digest, not verbatim, so the log cannot become a
   * secondary store of whatever secrets a tool call carried. Pruned by cron to
   * stay inside the Convex free-tier storage budget.
   */
  mcpToolAuditLog: defineTable({
    projectId: v.id("projects"),
    ownerId: v.string(),
    providerId: v.string(),
    toolName: v.string(),
    status: v.union(
      v.literal("ok"),
      v.literal("error"),
      v.literal("denied"),
      v.literal("blocked"),
    ),
    argsDigest: v.string(),
    /** Digest of the redaction outcome: how many spans were removed, and by which rules. */
    redactionSummary: v.optional(v.string()),
    durationMs: v.number(),
    errorMessage: v.optional(v.string()),
    createdAt: v.number(),
    /**
     * The logical MCP tool call this row describes.
     *
     * One real request produces exactly one row with a given value here, so a
     * repeated value means a genuinely repeated request rather than a replayed
     * log write. That distinction was previously impossible to make from this
     * table.
     */
    mcpInvocationId: v.optional(v.string()),
  })
    .index("by_project_and_createdAt", ["projectId", "createdAt"])
    .index("by_createdAt", ["createdAt"])
    .index("by_invocation", ["mcpInvocationId"]),

  /** "Notify me when Pro launches" sign-ups (#250), one row per email. */
  proWaitlist: defineTable({
    email: v.string(),
    /** Clerk user id, when `email` is one of that user's verified addresses. */
    userId: v.optional(v.string()),
    createdAt: v.number(),
  })
    .index("by_email", ["email"])
    .index("by_userId", ["userId"]),

  /** A user's Slack account, which can start work in one of their projects. One row per user. */
  chatAppLinks: defineTable({
    userId: v.string(),
    // The one-time connect code, until it is used.
    codeHash: v.optional(v.string()),
    codeExpiresAt: v.optional(v.number()),
    // Set once a code was typed in Slack.
    teamId: v.optional(v.string()),
    teamName: v.optional(v.string()),
    slackUserId: v.optional(v.string()),
    slackUserName: v.optional(v.string()),
    // Where requests go. None: they are refused.
    projectId: v.optional(v.id("projects")),
    dailyLimit: v.number(),
    // Requests taken on `day`, a UTC date.
    day: v.optional(v.string()),
    used: v.optional(v.number()),
    // The empty chat of a refused request, which the next one takes.
    unusedConversationId: v.optional(v.id("conversations")),
  })
    .index("by_userId", ["userId"])
    .index("by_codeHash", ["codeHash"])
    .index("by_teamId_and_slackUserId", ["teamId", "slackUserId"])
    .index("by_projectId", ["projectId"]),

  /** A Slack command and where its answer goes. Deleted after 30 minutes, when Slack takes no more answers. */
  chatAppRequests: defineTable({
    userId: v.string(),
    requestHash: v.string(),
    conversationId: v.id("conversations"),
    // Lets anyone answer in the person's Slack: cleared once used, never logged.
    responseUrl: v.optional(v.string()),
    projectUrl: v.string(),
  })
    .index("by_userId", ["userId"])
    .index("by_requestHash", ["requestHash"])
    .index("by_conversationId", ["conversationId"]),

  /** Problem reports from the user menu. Deleted with the user, pictures too. */
  feedbackReports: defineTable({
    userId: v.string(),
    message: v.string(),
    details: feedbackDetailsValidator,
    pictureId: v.optional(v.id("_storage")),
    requestId: v.optional(v.string()),
  })
    .index("by_userId", ["userId"])
    .index("by_pictureId", ["pictureId"])
    .index("by_userId_and_requestId", ["userId", "requestId"]),

  /** A browser that shows alerts while Codenaya is closed (ADR 0021). Never logged: address and keys together let anyone alert it. */
  pushSubscriptions: defineTable({
    userId: v.string(),
    endpoint: v.string(),
    p256dh: v.string(),
    auth: v.string(),
    needsYou: v.boolean(),
    finished: v.boolean(),
    failed: v.boolean(),
    updatedAt: v.number(),
  })
    .index("by_userId", ["userId"])
    .index("by_endpoint", ["endpoint"]),
});
