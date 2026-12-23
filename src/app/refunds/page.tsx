import type { Metadata } from "next";
import Link from "next/link";

import { LegalContact, LegalEmail, LegalPage } from "@/components/legal-page";
import { formatCredits, PLANS } from "@/features/billing/plans";

export const metadata: Metadata = {
  title: "Refund Policy — Codenaya",
  description: "How to cancel Codenaya Pro, when a payment can be refunded, and how to ask.",
};

const { pro } = PLANS;

// Dodo only accepts a customer's request within 7 days of purchase:
// https://docs.dodopayments.com/features/transactions/refunds
const REFUND_REQUEST_DAYS = 7;
/** A refund needs fewer used credits than this: 10% of the period's credits. */
const REFUND_CREDIT_LIMIT = pro.monthlyCredits / 10;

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
          <strong>Your first {pro.name} payment:</strong> we refund it in full if you email us within{" "}
          {REFUND_REQUEST_DAYS} days of paying and have used less than 10% of that period&apos;s{" "}
          {formatCredits(pro.monthlyCredits)} credits, which means fewer than{" "}
          {formatCredits(REFUND_CREDIT_LIMIT)} credits.
        </p>
        <p className="mt-3">
          <strong>Renewal payments:</strong> these are not refunded automatically. Email us and we will
          review your request and decide case by case.
        </p>
        <p className="mt-3">
          Otherwise, we do not refund a subscription period that has already started, except where the
          law requires it.
        </p>
      </section>

      <section>
        <h2>How to ask</h2>
        <p>
          Refund requests are made by email only. Write to <LegalEmail /> from the email address on your
          account and tell us the date of the payment. We review each request ourselves. X is for general
          questions, not refund requests.
        </p>
        <p className="mt-3">
          Refunds go back to the original payment method through Dodo Payments, our merchant of record.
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
