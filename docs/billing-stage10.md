# Stage 10a: owned cancellation controls

Cancel schedules the end of renewal; uncancel only removes that schedule while a
settled period remains unexpired and the canonical provider state is active. Holds
block uncancel, but never cancellation. The server chooses the owned active
subscription; requests carry no IDs or timing. Management ignores checkout flags.

The Billing tab calls uncancel "Continue my subscription". It is offered until the
paid period ends, whether renewal was cancelled there or in Dodo's portal. A
subscription ended at once in the portal can't be restored at Dodo: the tab says so,
access and credits stay until `paidThrough`, and checkout opens again after it.

Claims serialize opposing operations. Definite refusals release them; confirmed
and ambiguous writes stay pending through a persisted 60-second dispatch window
(`controlWriteUntil`, matching both routes' maxDuration). Canonical reconciliation
clears only on a read started strictly after both this deadline and any recorded
result time (`controlResultAt`). Before-result reads cannot release the write lock.
The trusted deadline is returned by prepareControl and passed only in server config;
the adapter refuses at entry and immediately before PATCH if expired and aborts at
the smaller of its 15-second timeout or remaining window. Missing deadline preserves
the deletion executor's separate adapter contract. Old claims without the optional
window use claim time + 60 seconds. Claims have no unconditional timer release. Polling checks
pending controls in every local status, with an indexed bounded read and active
cadence. Pending findings emit claim/read-specific receipt IDs, including repeated
active provider status, so every fresh recovery read can reach reconciliation.
Reread IDs are deduplicated before applying the resource limit. A route crash after
claiming or lost result is covered by the same post-window poll wakeup. The claim
itself makes the customer due just after `controlWriteUntil` and schedules one
selection for that moment, so a change normally clears within a minute or two. A
poll inside the window keeps that due time. If the early read fails, or the result
is recorded after it, the claim stays pending until a later cron poll proves it.

Only canonical reconciliation writes cancelAt (settled paidThrough when scheduled,
absent otherwise). Controls never change settled periods, lots, credits or recovery
markers. controlRenewable is an additive optional canonical provider-state bit;
old rows cannot uncancel until read. No migration/backfill is required. All added
schema fields are optional and existing rows remain valid.

## Pinned provider evidence

Published source, fetched without installing: `dodopayments@2.63.0`:

- [subscriptions.ts](https://unpkg.com/dodopayments@2.63.0/src/resources/subscriptions.ts)
  lines 55–75: GET/PATCH `/subscriptions/{subscriptionID}`; line 562: retrieve
  `cancel_at_next_billing_date: boolean`; line 1786: update optional boolean/null.
  We send literal true for period_end and false for resume, then freshly retrieve.
  Lines 1838–1852 explicitly document `status: "cancelled"` for immediate cancel;
  this timing is reserved for 10c, never accepted by user routes. `cancelled_at`
  (690) describes an already cancelled subscription, not scheduled period expiry.
- Subscription customer (580–582), product_id (634), status (650) and subscription_id
  (655) bind the retrieve. Subscription has no business_id, so the adapter checks
  [customers/customers.ts](https://unpkg.com/dodopayments@2.63.0/src/resources/customers/customers.ts)
  lines 198–203: Customer.business_id and customer_id via GET `/customers/{id}`
  both before dispatch and during fresh confirmation. Mode selects the fixed API host.
- [customers/customer-portal.ts](https://unpkg.com/dodopayments@2.63.0/src/resources/customers/customer-portal.ts)
  lines 20–29: POST `/customers/{id}/customer-portal/session`, `send_email` is a query
  parameter, not JSON; customers.ts 229–230 returns `{ link: string }`.
  Portal hosts and exposed actions are not proven by these types. Portal stays out
  of 10a; 10a2 must remain fail-closed pending the stage-13 host/action evidence.

Injected fetch, bounded response reads, manual redirects and a total 15-second
abort budget; no automatic write retry or provider URL/body/error logging. Unknown
writes remain unknown. SDK types do not establish scoped-key PATCH permissions,
production behavior, redirect handling or cancellation timing in a real account;
those remain stage-13 gates. A client abort/deadline prevents late dispatch but
cannot prove that an already accepted provider write will not execute later. The
window is an approved operational bound, not provider transaction fencing; late
completion behavior needs stage-13 verification and support handling. No provider call was made to develop this change.

## Verification

CI on the exact pushed head is the gate. Local typecheck, lint, tests, build,
install, servers and deployment were prohibited. Added mocked adapter/routes,
pure rule and convex-test cases cover claims, ownership and settled-money safety.

## 10c deletion executor

`billingCancellation` runs independently of checkout enablement. A 15-minute sweep
selects at most five due obligations in the deployment mode. Each action makes at
most 20 sequential external requests, including the immediate adapter's nested
ownership GETs, PATCH and confirmation GETs. Every retry starts with a fresh read;
unknown user controls never replay an uncancel. No deploy or provider operation
was performed while implementing this executor.

The separate optional `cancellationLeaseId`/`cancellationLeaseExpiresAt` fields do
not change the receipt lease. Claims last ten minutes and fence commits by lease,
generation and input revision. Crashes consume an attempt; eight failures move
the obligation to indexed support. Backoff starts at 15 minutes, caps at one day,
and honors Retry-After up to that cap. Successful chunks preserve the failed-pass budget; temporary blockers retry a fresh pass and eventually require support.

`cancellationProgress` stores a fixed discovery window, phase, page, within-page
offset and local cursor; it never stores an unbounded resource list. Discovery
covers subscriptions since epoch, then every known local subscription, then
payments through the end of subscription cancellation, then every local purchase.
Full lists continue; the existing page cap requires support, never completion.
Findings use the existing synthetic-receipt queue. A new receipt invalidates the
proof and requires a fresh pass; it never creates a second grant path.

Completion requires exhausted discovery and local pages, ended owned subscriptions,
expired unpaid checkouts with fresh failure/no-payment evidence, no uncertain
creates, no unresolved receipts or checkout lock, and no processing/unmatched
charge. Any succeeded charge created at or after deletedAt minus provider clock skew requires support/refund review, even when already settled locally; no refund occurs. A verified late-bound customer ID can recover independently of the creation-state flag; completion then sets that flag to `ready` so retention can expire the row, while the owner stays deleted and held. An outstanding creation lease blocks completion: a fresh one retries and a stale one requires support.
Periods, lots, entitlements, tombstones and financial dedupe are never shortened
or deleted here. Hard support cases require new evidence or operator recovery: missing customer ID, unresolved creates without resource IDs, ownership mismatch, page caps and exhausted attempts. Open sessions, processing payments, unresolved receipts and checkout locks retry with backoff.

New evidence alone calls `queueDeletionRecovery`: reset attempts/outcome, mark due,
and increment input revision. Keep the live cancellation lease and old progress;
the next claim resets mismatched progress. Retention must additionally enforce all
its existing resource-marker, receipt, hold, watch and pending-control blockers,
require `cancellationRecoveryRequired === false` and outcome `complete`, and refuse
a live cancellation lease. All new schema fields are optional; no backfill/deploy
is included. Verification is exact-head CI only, per lane rules.
## Durable deletion obligations (10b)

The signed Clerk deletion path tombstones each mode's existing billing customer
in the same transaction as the user, sets a recovery obligation, and invalidates
in-flight reconciliation via generation/inputRevision. Resource markers are
paged in batches of 20 using existing customer index prefixes; a customer
obligation covers work before these pages finish. Financial rows survive
`purgeUserData`; retention is separate (10d).

Late customer/session/payment/subscription evidence is retained without granting
benefits. New evidence reopens recovery (including support/complete), resets its
attempt budget and advances inputRevision. Bindings compare stored IDs, payment
application compares its stored state, and ended subscription facts do not reopen
recovery. A renewable subscription fact still requires recovery if its marker was
cleared; it is fresh evidence that stopping future charges is not yet proven. This invalidates 10c's pinned evidence without releasing its live
cancellation lease, so opposing provider writes remain serialized. Duplicate
Clerk deletion preserves the first deletedAt and support/complete unless resource
markers reopen the obligation. Unknown creates remain pending for recovery or
support; deletion never creates a remote customer.

Credit charges can update existing usage rows after a tombstone, but cannot
insert missing per-user credit/spend rows. Only the tombstone blocks that insert:
Clerk deletion writes one even when no `users` row existed, and a user whose
mirror never arrived is metered normally. Site-wide model spend still records
incurred costs. Billing holds alone do not block charging. No deletion helper
shrinks paid periods, credit lots or refunds money. This PR records obligations;
10c executes provider cancellation. Billing enablement requires 10b–10d together.

### 10c review fixes and remaining limits

The sweep preserves the live lease-expiry wakeup when new evidence arrives.
Completion persists provider-proven ended subscriptions and terminal purchases in
the same fenced transaction as marker clearance. It rechecks child markers,
nonterminal states and pending controls before completing. This final check reads
at most 101 rows from each existing customer index; more than 100 subscriptions
or purchases requires support, never inferred completion. Paid periods remain
unchanged. Receipt and reconciliation leases remain owned by their existing paths.
Support obligations alone do not keep the active poll cadence; customers without
provider IDs stop polling. Ownership GET uses the shared bounded reader and
MAX_PROVIDER_BODY_BYTES, including error-body cleanup.

Deferred review findings:
- P2-5: provider offset pages still assume stable ordering. A persisted page-ID
  digest/restart contract needs a separate progress-schema change and pagination
  regression coverage. Until then, provider reordering can skip discovery entries;
  the bounded local-resource check does not prove remote list stability.
- P2-9: newly recorded receipts advance inputRevision and restart discovery. This
  preserves fencing but can require quadratic work for large histories. Progress
  reconciliation with newly ingested evidence is deferred; attempts never imply
  completion. The full-page test deliberately seeds dedupe receipts to isolate
  pagination and does not establish efficient discovery with new receipts.

Regression tests cover late settled charges in both payment and purchase phases,
clock-skew boundary, live-lease sweep wakeups, capped numeric/date Retry-After,
late-bound customer IDs, retry exhaustion, leftover markers/states/controls and
atomic terminal state persistence. Existing billingFulfill coverage verifies no
grant or credit account after owner deletion. Tests are authored for CI only.

Authorization follows the existing feature-local billingCheckout convention:
validateInternalKey first, then verifyAuth and both ownerTokenIdentifier/subject
checks against the resource's customer. The small domain helper is intentionally
local; broad admin/auth consolidation would change unrelated trust boundaries.
Same-origin and JSON guards are the identical established shared request helpers.

### Recovery completion contract (10b → 10c)

Before clearing a resource marker, 10c MUST persist the confirmed local terminal
purchase state or ended subscription status in that same fenced transaction.
It MUST NOT complete while a purchase is processing/open/unknown or a subscription
is renewable, or while a control claim can still dispatch. Discovery must retain
all resource IDs. This lets duplicate deletion batches and canonical ended-state
replays preserve completion instead of cycling complete → pending. Duplicate
Clerk deliveries do not advance generation/inputRevision; new resource evidence
advances only inputRevision and never releases a live receipt/recovery lease.
Existing usage rows remain chargeable after deletion.

## 10d: deleted billing record retention

`BILLING_RECORD_RETENTION_MONTHS = 18` in `src/features/billing/retention.ts`
means UTC calendar months after deletion, clamped to month end and preserving the
UTC time of day. The daily 03:00 UTC retention cron pages ten customers and deletes
at most 190 financial children plus ten customers per transaction. Destructive
child pagination drains indexed prefixes in order: grants, adjustments, receipts,
purchases, subscriptions, customer last. A surviving customer is the resume marker;
the next daily sweep can recover a lost continuation. Customer pagination keeps a
fixed `deletedAt > undefined` index range across continuations; retention age is
checked separately using each transaction's clock. Every deletion transaction
rechecks explicit recovery completion (`required === false`, outcome `complete`),
resource markers, uncertain customer creation, unfinished recovery progress, pending
controls, active adjustment holds, pending/review/unknown refunds, open purchases,
unresolved counts and actual receipt states (including unmapped quarantines for
the same mode and provider customer), reversal watch and receipt/cancellation leases.
Financial disputes in opened/challenged/expired/other states block purge using
`disputeHolds` semantics even if an operator released the access hold. Deletion's permanent
customer `hold` flag does not itself prevent retention expiry. Blocked customers stay
available for support; no obligation is created or forced complete by this purge.
A support obligation becomes eligible only after the audited `closeDeletionSupport`
(docs/billing-operator.md). A customer without a provider ID is eligible only when that
closure recorded that none was ever created.

User tombstones are never deleted. After the customer and payment mappings are gone,
late/replayed financial events are unmapped and quarantined without grants; no email
rebinding is attempted. No provider calls are made. New indexes support bounded
blocker checks and child deletion; there are no required fields or data backfills.
Existing rows missing explicit cancellation completion remain ineligible. Index
backfill must complete before enabling the new cron; deployment is outside this PR.

Review regressions exercise advancing-clock page-two/partial continuations,
operator-released but unresolved disputes, and provider-customer quarantine scope.
These use convex-test; real backend query-bound cursor validation is not yet proven.

## Stage 10a2: owned portal (live mode disabled pending verification)

`POST /api/billing/portal` accepts only empty JSON, with the existing same-origin,
Clerk, rate-limit and authenticated Convex bridge guards. `prepareControl` selects
only the live caller's bound customer using both token identifier and subject.
Portal access requires no active subscription and remains available on holds and
with checkout disabled; deleted/unbound owners are refused. It makes no local
billing writes, refunds, grants or changes to settled access/recovery obligations.

The adapter implements the pinned 2.63.0 contract directly using the existing
injected fetch convention (no SDK dependency):
[customer-portal.ts](https://unpkg.com/dodopayments@2.63.0/src/resources/customers/customer-portal.ts)
lines 20–29 send POST `/customers/{id}/customer-portal/session` with query
`send_email=false`, no return URL; `CustomerPortalSession.link` is the response.
Before that it reads GET `/customers/{id}` and refuses unless the customer and its
`business_id` match the configured business, as the cancellation adapter does.
It refuses redirects, bounds response bytes and time, and sanitizes all failures.
Only the owned validated HTTPS URL is returned, with `no-store`; never log or
persist it. Every route response, including refusals, is `no-store`.

`DODO_PORTAL_HOSTS.live_mode` intentionally remains empty: live requests return
`503 { code: "portal_unavailable" }` before any provider call. `test_mode` lists
only `test.customer.dodopayments.com`: documented test portal host, session link
not yet observed ([customer portal](https://docs.dodopayments.com/features/customer-portal)
gives it for the static login page). Static login hosts do not prove API
session-link hosts: a link on any other host is still refused, and its hostname
alone is logged. Stage 13 must prove the exact host separately in each mode and
check merchant actions (period-end-only cancellation; plan changes, pause and
retention offers off) before a reviewed change to the live list.
Immediate/next-cycle cancellation settings are independent; documentation is not
merchant configuration evidence. Any provider-side cancellation still preserves
settled paidThrough/lots; refunds and disputes remain in the reversal path.
