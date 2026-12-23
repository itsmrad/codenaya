import type { Metadata } from "next";
import Link from "next/link";

import { LegalContact, LegalPage } from "@/components/legal-page";
import { formatCredits, PLANS } from "@/features/billing/plans";

export const metadata: Metadata = {
  title: "Refund Policy — Codenaya",
  description: "How to cancel Codenaya Pro, when a payment can be refunded, and how to ask.",
};

const { pro } = PLANS;

// PROPOSAL: the owner has not approved these refund terms yet. Dodo only accepts a customer's
// request within 7 days of purchase: https://docs.dodopayments.com/features/transactions/refunds
const REFUND_REQUEST_DAYS = 7;
const REFUND_MAX_CREDITS_USED = pro.monthlyCredits / 10;

const RefundsPage = () => {
  return (
    <LegalPage title="Refund Policy" lastUpdated="December 23, 2026">
      <section>
        <p>
          This policy covers payments for {pro.name}, our monthly subscription. Our{" "}
          <Link href="/terms">Terms of Service</Link> explain what it costs and how it renews.
        </p>
      </section>

      <section>
        <h2>Cancelling</h2>
        <p>
          You can cancel at any time in <Link href="/settings/billing">Settings → Billing</Link>. You
          keep {pro.name} until the end of the period you have paid for, and you are not charged again.
          Cancelling does not refund payments you have already made.
        </p>
      </section>

      <section>
        <h2>When we give a refund</h2>
        <p>
          We refund your first {pro.name} payment in full if you ask within {REFUND_REQUEST_DAYS} days
          of paying and have used no more than {formatCredits(REFUND_MAX_CREDITS_USED)} of
          the {formatCredits(pro.monthlyCredits)} credits that came with it.
        </p>
        <p className="mt-3">
          Otherwise, we do not refund a subscription period that has already started, including renewals
          and unused credits, except where the law requires it. Nothing in this policy limits the rights
          the law gives you.
        </p>
      </section>

      <section>
        <h2>How to ask</h2>
        <p>
          Write to <LegalContact /> from the email address on your account and tell us the date of the
          payment. Refunds go back to the original payment method through Dodo Payments, our merchant of
          record.
        </p>
      </section>

      <section>
        <h2>What happens after a refund</h2>
        <p>
          When a {pro.name} payment is refunded in full, the paid period and its remaining credits end.
          Credits from that payment that you already used are deducted from credits you get later. A
          refund does not cancel your subscription, so cancel it too if you do not want it to renew.
        </p>
      </section>

      <section>
        <h2>Contact</h2>
        <p>
          Questions about this policy: <LegalContact />.
        </p>
      </section>
    </LegalPage>
  );
};

export default RefundsPage;
