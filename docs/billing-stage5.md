# Dodo reconciliation and fulfillment (stage 5)

`reconcileClaim` (`convex/billingReconcile.ts`) turns a stage 4 claim into money-correct
state. It reads the reconciler config (`readConvexBillingConfig("convex-reconciler")`) and
does nothing when the config is missing, its mode differs from the customer's, or the
customer has no provider id: receipts stay pending and back off. Otherwise it reads the
current payment and subscription for each `payment.*` and `subscription.*` receipt in claim
order, at most 20 reads per claim; receipts past the budget stay pending for the next claim.
A failed read (any status, timeout or malformed body) is never a business outcome: it is
logged with ids and status, the receipts that need it stay pending (backoff, then a
redrivable dead-letter), and the rest of the claim still commits. `refund.*` and `dispute.*`
receipts stay pending until stage 8. Event names and order are never trusted: only
`decideSettlement` on a fresh read decides a grant.

`commitReconciliation` (`convex/billingFulfill.ts`) applies the facts in one transaction:

- **Stale.** A changed generation or revision, or a receipt that is not this customer's and
  pending, returns `stale` with no writes.
- **Fenced positives.** A grant for a live owner commits only under that unchanged fence, with
  no hold, no unresolved (pending, processing or quarantined) refund or dispute for the customer, no unmapped refund or
  dispute naming the payment (a full bounded read blocks), and no account enabled in the other
  mode. Pending positives left for later claims do not block, so a backlog drains. A blocked
  payment writes nothing and keeps its receipts pending while everything else commits
  (`blocked`). A business outcome never throws.
- **Exactly once.** A payment matches its purchase by payment id, then by an unbound checkout
  session. Only a verified positive binds a payment to a checkout; unreadable reversals can
  stage that binding for support review without settling or granting. A declined
  attempt leaves the session to its retry. A Pro payment for an owned subscription with no purchase gets a
  server-created `renewal:<payment>` purchase (also when it carries an already settled checkout's
  session); any other unmatched payment, including a second top-up for a settled checkout, is
  recorded quarantined. A settled purchase never
  grants again. A grant from another purchase for the same period, or another subscription still
  paid through it (active, cancelled or expired), quarantines the purchase. Every purchase
  quarantine is logged with ids and reason.
- **Grant.** The account is enabled first (`paidCreditsVersion` and `paidCreditsMode`, with
  this month's Free state stored from legacy usage), so the grant pays off debt. The amount is
  the purchase's immutable `terms.credits`. Periods get a `current_period` lot plus the capped
  rollover; top-ups expire 12 months after settlement. The plan stays as it is. A deleted
  owner's purchase settles with `cancellationRecoveryRequired` and grants nothing.
- **Non-grant outcomes.** Processing, failed and cancelled update only a purchase already bound
  to that payment. A charge whose total is zero or less, with no purchase of its own, is final and records nothing;
  a positive total with a bad currency stays quarantined and visible.
  A payment matching another customer's purchase is final and alerted: it never writes that
  purchase and never holds this customer's fence.
- **Subscriptions.** Cancelled, expired and failed statuses end the row, `cancelAt` follows the
  provider, `paidThrough` never shrinks, and a replay never reactivates an ended row. An active
  subscription to our Pro product in the customer's mode gets its row even when its first payment
  settled nothing (a $0 total, say), so its later renewals are owned. That row is `pending`: it
  grants no credits or Pro access, and it refuses a second Pro checkout.
- **Receipts.** A receipt is processed when all its resources reached a final outcome. Other
  mismatches quarantine it as `unsupported`: counted unresolved for support, but only a refund or
  dispute blocks grants.

## Early receipts (5c)

A verified receipt whose provider customer is not mapped yet is stored `quarantined`
(`unmapped`) with its payload's `providerCustomerId`. Dodo saw a 2xx and will not redeliver, and
a replay of the same event is a duplicate, so `associateUnmappedReceipts` (`convex/billing.ts`)
attaches these rows through our own bindings only, never metadata or email:

- `bindCustomer` attaches by provider customer id, also for a deleted or held owner, whose
  receipts still need processing for suppression and recovery.
- `bindPurchase` attaches by payment id when it binds one. A row whose stored provider customer
  differs from the customer's never attaches.
- `recordReceipt` maps a new receipt in its own transaction, by the payload's provider customer or,
  when the payload has none, by the purchase already bound to its payment, so a binding that
  commits while the receiver is working is never missed.
- A same-digest redelivery that now maps attaches the existing row. A different digest marks an
  unmapped row `digest_mismatch` and leaves it unmapped.
- `commitReconciliation` attaches by payment id for each positive payment (whose read showed this
  customer) before any grant. If anything attached, no positive commits in that transaction.

An attached `unmapped` row becomes pending; a `digest_mismatch` row stays quarantined for an
operator. Both are counted in `unresolvedReceipts` and move the customer's `inputRevision` once,
and an attached refund or dispute (pending or quarantined) blocks the customer's grants. Batches
of 50 continue through `associateMoreUnmapped`, which pages through the index range.
