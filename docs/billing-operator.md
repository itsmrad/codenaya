# Billing operator recovery

These functions are internal mutations in `billingOperator`. Run them with
`npx convex run billingOperator:<function> '<json>'`. Every production invocation
requires explicit approval. Use a non-email operator alias (1–64 characters) and
a review reason (1–500 characters). Reasons are stored in the audit, never logged.
Rows keep the latest operator audit with fresh `previousState`, rather than an audit history.

- `resolveReceipt({eventRef, action: "attach" | "dismiss", operator, reason})`
  repairs quarantined receipts. Attach uses the purchase bound to the payment in
  the receipt's mode, even when the payload's customer conflicts. It can move an
  unsupported negative from the wrong parent. Digest mismatches stay quarantined
  for a separate reviewed redrive. Dismiss refuses mapped negatives and unmapped
  receipts with a bound purchase.
- `placeSupportHold({customerRef, operator, reason})` returns an adjustment id.
  Place it before initiating a dashboard refund. Each hold is independent.
- `releaseHold({adjustmentRef, operator, reason})` releases a support hold, or a
  reviewed dispute with status `expired` or `other`. A different provider status
  invalidates that dispute override. It does not restore reversed credits.
- `resolveUnreadableReversal({customerRef, eventRef, generation, inputRevision,
  amountMinor, operator, reason})` resolves an owned, dead-lettered negative
  after manual review. Read the customer's current generation and input revision
  before invoking it; a changed fence refuses the write. The bound purchase must
  have a known positive gross total. `amountMinor` is the reviewed **cumulative
  reversal of the whole payment**, not an incremental debit. It must be an integer
  between zero and the gross total. Use `null` to record no reversal with a reason; it is stored distinctly from a reviewed zero.
  Gross is saved from verified payment reads, never reconstructed from principal;
  older rows without it refuse with `CONFLICT` until a fresh reconciliation (use
  `billingQueue:redriveReceipt` for a mapped dead-letter) records verified gross.
  A verified positive with unreadable reversals can stage its payment binding and
  gross through an owned terms-matched checkout session/intent, or create a renewal
  purchase from an independently owned subscription/product. A first Pro checkout
  can stage without a subscription row; an existing foreign/product-mismatched row
  refuses staging. Immutable checkout credits apply even if catalog credits changed.
  Staging uses unique
  payment and grant keys and does not settle, grant, enable an account or advance
  paid-through. Staging refusals keep unreadable-reversal receipts pending for retry;
  existing foreign-payment support quarantine behavior remains unchanged. Reserved
  grant keys are kept conservatively, including on settled replay or quarantine.
  Operators never choose the purchase. A reviewed receipt
  authorizes a queued payment retry to settle net of that cumulative reversal even
  when the amount remains unreadable. New unresolved negatives still fence grants.
  Existing reversals never decrease; repeated amounts do not revoke twice, and
  processed receipts cannot be targeted. The normal reversal path handles rollover,
  debt and fully reversed periods. Other unresolved negatives remain fenced.

- `closeDeletionSupport({customerRef, generation, inputRevision, evidence,
  noProviderCustomer?, operator, reason})` closes a deleted owner's obligation that
  automatic recovery moved to `support`; until then retention never purges it.
  `evidence` is a reference to the reviewed proof (1–200 characters, no email), stored
  in the audit and never logged. Read the current fence first. A repeated call
  changes nothing and keeps the first audit.
  - It refuses while a receipt, refund, dispute, hold, lease, checkout lock,
    subscription or control is open or unknown. Every purchase must be terminal,
    settled with its original grant, or fully reversed by recorded provider facts.
    It also refuses while the latest provider read says a subscription is active, even
    if its local status has ended, and when a counted refund later failed or a counted
    dispute was later won or cancelled: that money was not returned. No function clears
    that second case yet, so it stays in support.
    Resolve those first with the functions above or in the dashboard, then let
    reconciliation record the result.
  - Steps, in order:
    1. Confirm in the Dodo dashboard that every subscription has ended. `support` does not
       prove it: recovery also stops there without cancelling, for example when no provider
       customer is bound or the subscription is for another product.
    2. Look for a late charge. If it granted no credits, refund it in full: closing is
       refused until the full refund is recorded. If it granted credits, closing does not
       need a refund, so refunding is a judgement call.
    3. Wait until the refund is processed locally (the purchase's `reversedMinor` has reached
       `totalMinor`, and the customer's `unresolvedReceipts` is 0) and the outcome is
       `support`. Release any support hold you placed for the refund.
    4. Read the current `generation` and `inputRevision` with the query in
       [What to monitor](billing-rollout.md#what-to-monitor), then run `closeDeletionSupport`
       with an evidence reference. Production needs the owner's explicit approval.
  - Timing: the first successful pass cancels in Dodo (up to three subscriptions a pass), but
    the local outcome can stay `pending` or `retry` for hours: a new receipt makes a pass
    discard its progress, and failed passes back off from 30 minutes to 24 hours, so eight
    failures take over two days to reach `support`. A payment made up to 5 minutes before the
    deletion also counts as a late charge and ends in `support`, even if it granted credits.
  - `noProviderCustomer: true` is required when no provider customer is bound, and
    refused otherwise. It records that the dashboard shows none was created for this
    owner. A creation still inside its two-minute lease, or any purchase or
    subscription row, refuses. A customer that does exist must be bound instead with
    `npx convex run billing:bindCustomer '{"customerRef": "...", "customerId": "..."}'`,
    which restarts automatic recovery; `resolveUnknownCustomer` refuses a `preparing` row.
  - A bound row can be in support because of a stale creation lease. That create may have
    made a second provider customer, so look for one in the dashboard before closing.
  - It clears recovery markers only. It grants, refunds, releases and calls nothing,
    and later evidence reopens the obligation. Retention still applies its own
    checks and the full 18 months.

No operator function writes refunds or disputes to the provider.
