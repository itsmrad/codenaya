# 0011. Credit metering: usage-based accounts, a per-run ledger, priced by the catalog

- Status: Accepted
- Date: 2026-10-29
- Related: #105 (credits and billing), ADR 0010 (the priced catalog), ADR 0009 (promo runs)

## Context

The pricing page promises Free users 20 credits a month; retained paid credits have a 60-credit daily ceiling
(`src/features/billing/plans.ts`), but nothing counted or enforced them: platform runs
were unmetered, so any account could spend the platform keys without limit. #105 fixes
the numbers (1 credit = $0.01; credits = provider cost × 1.5) and the eventual Polar
billing. This ADR covers metering and enforcement only. Payments come later.

Constraints:
- ADR 0010 already gives each platform route a price (provider cost per 1M tokens), so a
  run's cost follows from its tokens.
- Agent runs are Inngest functions that replay. A run can be cancelled (`cancelOn`) or
  fail mid-way, and neither path reaches the end of the function.
- Queries can't read the clock, and the send path has one Convex round-trip budget.

## Decision

- **Accounts store usage, not a balance.** `creditAccounts` (one per user,
  `by_userId`) holds `plan`, `periodStartsAt`/`periodUsed` (UTC calendar month) and
  `dayStartsAt`/`dayUsed` (UTC day). There's no row until the first metered run. A
  period that has ended counts as unused (`currentUsage`), so grants reset lazily, with
  no cron. What's left is `plan grant − used` (`creditStanding`). Top-ups (#105) add a
  field rather than change this shape.
- **One ledger row per run.** `creditLedger` (`by_messageId`, `by_userId`) holds the
  run's running `inputTokens`, `outputTokens`, `costUsd` and the `credits` charged. BYOK
  and promo runs are recorded at 0 credits, for usage history.
- **Charges set totals, they don't add.** `process-message` keeps the run's running
  totals in memory, rebuilt from memoized inferences on every replay, and after each
  inference a `record-usage-N` step sends them to
  `credits.recordRunUsage`. The chat title is made by a function of its own (`generate-title`), so
  that no turn waits for it. It sends its usage once, and the row keeps that part in `title` and
  adds it to the run's totals. A Stop doesn't cancel the title: a call that was made is charged. A title not yet called for is
  refused after a Stop, but still made when the reply is simply done.
  The mutation ignores totals that didn't grow and charges
  the account only `creditsForCost(total) − creditsForCost(previous provider cost)`. A retried or
  replayed step is a no-op, and a failed one is caught up by the next, or by the
  `record-usage-final` step at the end of a finished run. A cancelled or failed run
  is charged for what it used. A failure to record is logged and never
  fails the run. A call still running when the owner presses Stop (or sends a message that
  replaces the reply) never reaches the run, so Convex charges an estimate: its input, plus
  the reply text already written. The run stores that input's price right before each call
  (`openModelCalls`), its usage record removes it, and `endRun` charges what is left in the
  transaction that stops the reply. The row also holds the run's totals from before the call: the
  estimate is added to those, so a call the ledger already holds isn't charged again, and usage
  that still arrives replaces the estimate. A run that ends by itself is never charged by
  estimate, and nothing the provider writes after the Stop is charged. The owner comes from the message's project, not from the caller.
- **Cost is the catalog price.** `costUsd(route pricing, tokens)` for the coding model and
  the utility (title) model. `RunModel.metering` carries `source` and both prices. The
  env's curated catalog has no prices: enforced agent routes reject these instead of
  running unmetered. A genuinely priced-zero route is still valid. An unpriced utility
  route falls back to the priced coding model for titles.
- **Enforced at send and execution.** Production always enforces; development/tests
  opt in with `CREDIT_LIMITS_ENFORCED=true`. Both sends check before writes or cancellation.
  Gates use the existing authoritative entitlement reader, including debt, holds and
  retained lots, and fail closed on inconsistent paid-mode markers. This does not
  enable paid billing or change its rollout controls. The still-disabled paid UI
  retains its legacy display until that separate rollout.
  All platform requests, including promos, transcription and editor utility AI, need
  credits above zero; BYOK remains independent. A platform swarm needs at least 20
  remaining credits (20 is sufficient), regardless of its model's ordinary estimated step minimum.
  At parent execution, a transactional claim checks the stored owner, mode and funding
  before any inference. One live platform swarm per account is admitted; queued sends
  can be refused if another run spends their balance first. Claims bind to the Inngest
  execution ID. The durable budget step keeps admission across replays, including
  already-started older swarms. Ordinary Build/Plan runs retain their snapshot budget.
- **Admitted swarms finish past zero.** Parent and late workers retain step, cost,
  timeout and cancellation bounds and continue progress metering. Free courtesy overage
  is not charged or converted into paid-credit debt, while full provider cost and
  model spend remain recorded. Incremental incurred cost is separate from charged
  ledger credits so waived usage is never rebilled. Legacy workers with saved start
  and finish steps return their persisted summary, self-check and written paths without
  resolving a model or performing new inference, even after the parent ends. The live notice follows the saved
  processing swarm, independently of the composer's next model selection.
- **Rules live in `src/features/billing/credits.ts`** (pure, unit-tested). Convex
  functions are in `convex/credits.ts`. Both tables are purged with the account
  (`users.purgeUserData`).

## Alternatives considered

- **Store a balance and decrement it.** Simple to read, but a monthly grant, a daily cap
  and later top-ups all need resets or a cron, and a missed reset is a billing bug. Usage
  plus lazy reset needs no scheduler.
- **Charge once at the end of the run.** Cancelled and failed runs never reach the end, so
  they would be free. Charging per inference with set-semantics covers them.
- **One ledger row per inference, idempotent by step id.** Exact, but the usage view would
  have to aggregate dozens of rows per run, and the table grows far faster.
- **OpenRouter's `usage.cost`.** Exact for OpenRouter, but absent on the Anthropic, OpenAI
  and Groq routes ADR 0010 added, and different from the price the admin set.
- **The `@convex-dev/rate-limiter` component.** It's built for N-per-window counts. Credits
  are a weighted spend known only after the run, with a monthly and a daily window over
  the same counter.

## Consequences

- Admitted Free swarms may incur provider cost beyond the grant within their existing run bounds.
- A stopped call's text is known only when it is streamed through Convex. Without that only its
  input is charged, and we pay for the rest of the reply. Hidden reasoning and tool arguments are
  never in the estimate.
- Convex can't see that a call has failed while Inngest waits to retry it. A Stop in that wait
  still charges the call's input and its text.
- Editor AI (autocomplete, quick edit, prompt enhance) stays unmetered, with a platform zero-balance gate and rate limits. Meter it if its spend matters.
- Pro has no way to be bought yet: `plan` is always "free" until Polar (#105) sets it.
- Revisit for top-ups and Pro rollover (#105), or if per-inference writes on the run path
  become a cost.
