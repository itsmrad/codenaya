# Billing rollout (stage 13)

How to turn on Dodo billing ([ADR 0016](adr/0016-dodo-payments-convex-credit-authority.md)),
check it and turn it off again. Billing is off in production. This page holds variable
names only: never add a value, key, provider ID or customer detail.

**Every production step needs the owner's explicit approval, each time.** Approval of one
step, of this page or of a merge does not cover the next step.

## Variables per runtime

| Name | Next / Vercel | Convex receiver | Convex reconciler | Next and Convex must match |
| --- | --- | --- | --- | --- |
| `CODENAYA_DEPLOYMENT` | required | required | required | yes |
| `DODO_PAYMENTS_ENVIRONMENT` | required | required | required | yes |
| `DODO_PAYMENTS_BUSINESS_ID` | required | required | required | yes |
| `DODO_PAYMENTS_PRO_PRODUCT_ID` | required | – | required | yes |
| `DODO_PAYMENTS_TOP_UP_PRODUCT_ID` | when top-ups are on | – | when top-ups are on | yes |
| `DODO_PAYMENTS_API_KEY` | required | – | required | same business and mode |
| `DODO_PAYMENTS_WEBHOOK_KEY` | never set | required | – | – |
| `DODO_PAYMENTS_WEBHOOK_KEY_PREVIOUS` | never set | during rotation | – | – |
| `CODENAYA_BILLING_ENABLED` | `true` opens checkout | not read | not read | – |
| `CODENAYA_BILLING_TOP_UPS_ENABLED` | `true` sells top-ups | not read | not read | – |
| `CREDIT_LIMITS_ENFORCED` | required, `true` | not read | not read | – |
| `NEXT_PUBLIC_APP_URL` | required | – | – | – |
| `DODO_PAYMENTS_RETURN_URL` | required | – | – | – |
| `DODO_PAYMENTS_BRAND_ID` | optional | – | – | – |
| `CODENAYA_CONVEX_INTERNAL_KEY` | already set | already set | already set | yes (not in the preflight) |

- The receiver and the reconciler are one Convex deployment, so they share one environment.
- `DODO_PAYMENTS_BASE_URL` and `DODO_PAYMENTS_API_BASE_URL` must stay unset everywhere.
- `CODENAYA_DEPLOYMENT` on Next is read by the checkout route (requires #925).
- Credit limits are always enforced in production, but the Next billing config still refuses
  to load without `CREDIT_LIMITS_ENFORCED`.

| Deployment | Mode | App origin |
| --- | --- | --- |
| `production` | `live_mode` only | `https://www.codenaya.tech` only |
| `development`, `preview`, `staging` | `test_mode` only | HTTPS outside `codenaya.tech`, or localhost |

Keep billing off on Vercel Preview until it has its own test Convex deployment and origin. Never
give a non-production runtime a live key, or point it at the production Convex deployment.

## Preflight

`scripts/check-billing-config.ts` tries one runtime's variables against `readDodoConfig`. It
prints names with `ok`, `missing` or `invalid`, never a value, makes no network call, and exits
non-zero on any failure. A `PLACEHOLDER_*` value is `invalid` when the name is required.

```bash
preflight() {
  node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --import ./scripts/agent-eval/register.mjs \
    scripts/check-billing-config.ts "$@"
}
# Convex: pipe the deployment's own variables in, so no file is written.
preflight development convex-receiver --convex-env <(npx convex env list)
preflight development convex-reconciler --convex-env <(npx convex env list)
# Next: reads the process environment, and compares mode, business and products with Convex.
preflight development next --convex-env <(npx convex env list)
```

- Next is checked from whatever environment the command runs in. Under an Infisical wrapper that
  is Infisical's copy, not what Vercel holds. Vercel does not show sensitive values again, so the
  deployed route's answer (smoke step 5) is the final proof there.
- While checkout is off, `CODENAYA_BILLING_ENABLED` is the one Next line that may fail.
- The comparison with Convex is required before top-ups are turned on. On its own, the reconciler
  check passes without `DODO_PAYMENTS_TOP_UP_PRODUCT_ID`, because the name is optional there.
- It cannot tell a wrong key from a right one. The smoke steps do.
- For production, `npx convex env list --prod` reads live secrets: it needs the owner's explicit
  approval, and must never run without the pipe above.

## Launch checklist

Code. Each item requires the named PR, merged and deployed. All of them are on `main` (checked
2026-12-23); confirm each is deployed before ticking it:

- [ ] Checkout route: requires #925. Billing page: requires #928.
- [ ] Polling for missed events and abandoned checkouts: requires #927.
- [ ] Unknown-checkout and operator recovery: requires #936 and #939.
- [ ] Cancel and uncancel: requires #942. Customer portal: requires #950 and #957.
- [ ] Deletion obligations and recovery: requires #941 and #943. Retention: requires #944.
- [ ] Entitlement at send and at every platform inference: requires #949 and #951. Without them
      a dispute hold does not freeze spending.

Dodo dashboard, in test mode first. The live dashboard needs the owner's explicit approval:

- [ ] Products match `src/features/billing/plans.ts`: Pro (monthly) and the one-time top-up.
      Free is 20 credits a month.
- [ ] Webhook endpoint `https://<deployment>.convex.site/billing/webhook` with every `payment.*`,
      `subscription.*`, `refund.*` and `dispute.*` event. `subscription.payment_method_inactive`
      is recorded and ignored.
- [ ] "Allow Immediate Cancellation" switched **off**. It is on by default, and cancellation here
      is only at period end.
- [ ] Subscription pause and plan updates still off (their default).
- [ ] "Offer a Discount When a Customer Cancels" still off (its default). Those renewals would
      be granted in full, at a price nobody here chose.
- [ ] Discount codes, for Pro only: the Pro checkout shows the code box, and a discounted Pro payment
      gets the full period and credits. Anyone who has a code can use it, so for each code:
      - Never 100% off, alone or stacked: a zero total grants no credits, and the subscription still starts.
      - Keep it at 95% off or less on the $20 plan. Dodo refuses any payment under $1.00 including tax,
        or the same value in another currency, and only when the customer clicks Pay: the code box
        accepts the code and shows the low total. Seen in test mode on 2026-12-23: 99% and 96% were
        refused, 95% was paid.
      - Restrict it to the Pro product. A discounted top-up is quarantined.
      - Set a usage limit and an expiry date.
      - Set "Subscription Cycle Limit" to 1 for a first-month offer. Left empty, every renewal is discounted.
      - Deploy Convex before Next, and disable every code before rolling Convex back: older Convex code
        quarantines a discounted payment, so the customer pays and gets no credits.
- [ ] API key limited to the scopes the merged code uses.
- [ ] After the live purchase (turn-on step 7) and before step 8: open a real live portal link with
      "Manage billing" and confirm its host is `customer.dodopayments.com`. On any other host the page
      says the portal isn't available, and the Next log names the host. In the portal, confirm no
      immediate cancellation is offered, also once a period-end cancellation is scheduled.

Business. The owner confirms each:

- [ ] Merchant and payout eligibility, tax, refund terms, and the privacy and deletion wording
      (deleted accounts' billing records are kept for 18 months; requires #944).
- [ ] Every smoke step below passed in test mode, on the commits being released.

## Turn-on order

Convex first, so nothing is sold before it can be settled.

1. Convex production variables: set the receiver and reconciler names. Needs the owner's explicit
   approval.
2. Convex production deploy of the merged functions and schema. Needs the owner's explicit approval.
3. Live webhook endpoint in Dodo. Needs the owner's explicit approval. Run smoke step 2.
4. Vercel Production variables, with `CODENAYA_BILLING_ENABLED` still unset, then the preflight.
   Needs the owner's explicit approval.
5. Next production deploy with checkout off. Needs the owner's explicit approval. Checkout must
   answer 404.
6. Set `CODENAYA_BILLING_ENABLED` and redeploy: Vercel applies variables to new deployments only.
   Needs the owner's explicit approval, which must accept the exposure described below
   and the limits of the fulfillment pause (Rollback).
7. At once, one real purchase, checked with smoke step 3, then its refund (smoke step 7). Needs the
   owner's explicit approval. If the purchase is not fulfilled correctly, turn the flag off immediately (Rollback).
8. Only after step 7 passes, replace the pricing page's waitlist with public links to billing. Needs
   the owner's explicit approval.
9. Top-ups later, with `CODENAYA_BILLING_TOP_UPS_ENABLED`, once the preflight's Next and Convex
   comparison says `match` for the top-up product. Needs the owner's explicit approval.

**Exposure between steps 6 and 7.** There is no approved-user gate. The flag opens checkout to
everyone signed in: the route accepts them, and the billing page in Settings (requires #928) shows
its purchase buttons. Another customer can therefore pay before the first live purchase is checked.
Keep the time between the two steps short, and the public links off until step 7 passes.

The same flag also starts the Free model restriction (requires #949): from step 6, Free accounts can
pick only the default model, whether or not anyone has bought Pro. Turning it off lifts that again.

## Smoke steps

In test mode, on an isolated deployment. Repeating any of them in production needs the owner's
explicit approval.

1. The preflight passes for all three consumers and every comparison says `match`.
2. An unsigned `POST` to `/billing/webhook` answers 400. A 503 means the receiver is not configured,
   which includes a signing key that cannot be decoded.
3. Subscribe with a test account. The page stays pending until the webhook arrives; the return URL
   alone grants nothing. Then: one settled purchase, one period lot of 2,000 credits, Pro models.
4. Replay the same webhook from Dodo: 200, and no second grant.
5. Checkout answers 200 with a Dodo-hosted URL. A 503 means the Next config was refused; its log
   names the variable.
6. Cancel: access lasts until the paid period ends. "Continue my subscription"
   (uncancel) restores renewal at any time before that date. Requires #942.
7. Refund in the Dodo dashboard: the credits are revoked, and spent ones become debt. A full refund
   does not stop renewal: also cancel the customer's subscription in Dodo, unless they asked to keep
   it, and check that Dodo shows it cancelled or ending.
8. Delete an account that has a subscription: the provider subscription ends, nothing is granted later.
   Requires #941 and #943.
9. Practise the rollback below: checkout answers 404 while a pending payment still settles.
10. Practise the fulfillment pause below: a payment made during it stays `pending` and grants nothing,
    then settles once after resuming.

## Rollback

Turn off **new checkout only**. In production this needs the owner's explicit approval:

1. Unset `CODENAYA_BILLING_ENABLED` on Vercel and redeploy. Checkout answers 404.
2. Restore the waitlist on the pricing page and remove any public link to billing.
3. Leave everything on Convex running: webhook, fulfillment, reversals, reconciliation, expiry and
   deletion recovery (requires #943). Checkouts already open can still be paid, and must settle.
   Cancel (requires #942) and portal (requires #950) stay available on Next.
4. Never turn off credit enforcement: leave `CREDIT_LIMITS_ENFORCED` set to `true`.
5. Do not remove any other billing variable on Convex or Next (cancel and portal use the Next ones),
   except for the pause below, nor the Dodo endpoint, products or key. Do not delete billing rows.
6. Roll Next back only to a build that still reads paid entitlement, or paid users lose access.

### If fulfillment itself is unsafe

With wrong or duplicate grants, turning checkout off is not enough: open checkouts and renewals still
arrive. Pause fulfillment by removing `DODO_PAYMENTS_PRO_PRODUCT_ID` from the Convex deployment. In
production this needs the owner's explicit approval.

Only the reconciler needs that name, and reconciliation is the only path that grants credits. The
receiver still verifies and stores webhooks, which wait as `pending`. New checkouts are refused too.
Work already running can still commit, so allow 11 minutes (one customer lease) before relying on it.

It is a blunt pause, not a dedicated maintenance hold:

- **Time limit.** Attempts are still used up while paused. A receipt that arrives during the pause makes
  its tenth and last attempt after 8.5 to 10.2 hours, and is dead-lettered after 14.5 to 16.2 hours. One
  that was already retrying gets there sooner. Aim to resume within 8 hours.
- **Refunds and disputes stop too.** Credits are not revoked and new dispute holds are not placed.
- **Renewals wait.** A customer whose paid period ends during the pause is on Free until it settles.
- **Polling (requires #927) and deletion recovery (requires #943) stop**, so a deleted account's
  subscription can still renew. Cancel and uncancel (requires #942) reach Dodo but stay unconfirmed.

Tell affected customers that their payment is pending. To resume, with the owner's explicit approval for
each production step:

1. Deploy the reviewed fix to Convex.
2. Set `DODO_PAYMENTS_PRO_PRODUCT_ID` back to the same product, then run the reconciler preflight and the
   Next comparison.
3. Wait: `pending` receipts retry by themselves, up to 6 hours apart.
4. In `billingEvents`, find `quarantined` rows with reason `retries_exhausted`, and redrive them one by
   one with `billingQueue:redriveReceipt`, refunds and disputes first. Look again after 6 hours: a
   receipt that had used its last attempt is dead-lettered after resuming.
5. Refund in Dodo any payment that cannot be fulfilled correctly.

### Receiver outage and key rotation

If Convex was misconfigured, fix it quickly: the receiver answers 503 and Dodo retries a delivery
up to 8 times. After that only polling (requires #927) finds the event.

**Webhook key rotation.** After rotating in Dodo, move the old key to
`DODO_PAYMENTS_WEBHOOK_KEY_PREVIOUS` and set the new `DODO_PAYMENTS_WEBHOOK_KEY`. Dodo keeps the old
secret valid for 24 hours; remove the previous key after that. In production both changes need the
owner's explicit approval.

## What to monitor

Convex logs carry IDs and fixed codes only. Watch for:

| Signal | Meaning |
| --- | --- |
| `[billingWebhook] receiver not configured`, `[billingReconcile] reconciler not configured` | Paid events are not being processed. Act now. |
| `[billingQueue] receipt dead-lettered`, `receipt retrying`, `receipt backlog`, `sweep backlog` | A payment may be waiting for its credits. |
| `[billingFulfill] purchase quarantined`, `receipt quarantined`, `positives blocked` | Paid without credits, or blocked by an open refund or dispute. Review by hand. |
| `[billingReconcile] provider read failed`, `mode mismatch` | Dodo outage, wrong key or wrong mode. |
| `[billingCheckout] … outcome unknown`, `catalog mismatch` | A customer cannot retry checkout, or Next and Convex disagree on products. |
| `[billingReversals]` errors | Refund or dispute amounts need review. |

Also check in the Convex tables: the oldest `pending` row in `billingEvents`, purchases left in
`preparing`, `unknown` or `processing`, total credit debt, `cancellationRecoveryRequired` purchases,
and paid periods that differ from Dodo's. Portal links last 24 hours, so never log or share one.

**Deleted accounts that need support.** Nothing alerts anyone yet when deletion recovery gives up, and a
customer charged after deleting their account ends up there. Check for `billingCustomers` rows with
`cancellationLastOutcome: "support"` daily after launch, and weekly once stable. This query is read-only
and returns internal row IDs, times and counters, with no name, email, user ID or Dodo ID (the table view
in the dashboard shows user and Dodo IDs):

```bash
npx convex run --prod --inline-query '
const rows = await ctx.db.query("billingCustomers")
  .withIndex("by_mode_and_cancellationRecoveryRequired_and_nextAttemptAt",
    q => q.eq("mode", "live_mode").eq("cancellationRecoveryRequired", true)).collect();
return rows.filter(row => row.cancellationLastOutcome === "support").map(row => ({
  customerRef: row._id, deletedAt: row.deletedAt, generation: row.generation, inputRevision: row.inputRevision,
}));'
```

An empty list means nothing is waiting. For each row, follow the `closeDeletionSupport` steps in
[billing-operator.md](billing-operator.md).
