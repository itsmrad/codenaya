import type { Metadata } from "next";
import Link from "next/link";

import { LegalContact, LegalPage } from "@/components/legal-page";
import { formatCredits, PLANS } from "@/features/billing/plans";

export const metadata: Metadata = {
  title: "Terms of Service — Codenaya",
  description: "The terms for using the Codenaya browser IDE.",
};

const { pro } = PLANS;

const TermsPage = () => {
  return (
    <LegalPage title="Terms of Service" lastUpdated="December 23, 2026">
      <section>
        <p>
          These terms govern your use of Codenaya, a browser IDE with an AI agent, operated by
          Codenaya (&ldquo;we&rdquo;, &ldquo;us&rdquo;). By creating an account or using the
          service, you agree to them.
        </p>
      </section>

      <section>
        <h2>Your account</h2>
        <p>
          You are responsible for activity on your account and for keeping your sign-in details
          and any API keys you add secure.
        </p>
      </section>

      <section>
        <h2>Your content</h2>
        <p>
          You own the code, prompts and other content you create in Codenaya. You give us the
          rights needed to store and process it to run the service, including sending it to the
          AI and sandbox providers described in our <Link href="/privacy">Privacy Policy</Link>.
          Projects you publish to the showcase are visible to anyone.
        </p>
      </section>

      <section>
        <h2>Acceptable use</h2>
        <ul>
          <li>Do not use Codenaya to break the law or infringe the rights of others.</li>
          <li>Do not attack, overload or try to escape the sandboxes or the service.</li>
          <li>Do not use the service to build malware or to send spam.</li>
        </ul>
      </section>

      <section>
        <h2>AI output</h2>
        <p>
          AI-generated code can be wrong or insecure. Review it before you rely on it or deploy
          it.
        </p>
      </section>

      <section>
        <h2>Payments and subscriptions</h2>
        <ul>
          <li>
            <strong>Price</strong> — {pro.name} costs ${pro.priceUsdPerMonth} per month, plus any
            applicable tax, and includes {formatCredits(pro.monthlyCredits)} credits for each paid month.
          </li>
          <li>
            <strong>Renewal</strong> — {pro.name} renews automatically every month, and you are charged
            each time, until you cancel.
          </li>
          <li>
            <strong>Cancelling</strong> — you can cancel at any time in{" "}
            <Link href="/settings/billing">Settings → Billing</Link>. The cancellation takes effect at the
            end of the period you have paid for, and you keep {pro.name} until then.
          </li>
          <li>
            <strong>Continuing</strong> — if you change your mind before that date, you can continue the
            same subscription from the same page.
          </li>
          <li>
            <strong>Refunds</strong> — you ask by email and we review each request. Your first{" "}
            {pro.name} payment can be refunded within the limits in our{" "}
            <Link href="/refunds">Refund Policy</Link>; renewals are decided case by case.
          </li>
        </ul>
        <p className="mt-3">
          Payments are handled by Dodo Payments, our merchant of record and an authorized reseller of
          Codenaya. It sells you the subscription, takes the payment, handles sales tax and appears on
          your bank or card statement. Its{" "}
          <a href="https://dodopayments.com/legal/buyer-terms" target="_blank" rel="noopener noreferrer">
            buyer terms
          </a>{" "}
          also apply to your purchase.
        </p>
      </section>

      <section>
        <h2>Our right to act</h2>
        <p>
          We may review, limit, suspend or close any account, remove content, withhold or reverse
          credits, or refuse or cancel a subscription, at our discretion. We may do this when we see
          unusual activity, suspected fraud, abuse, a payment dispute or a breach of these terms, and
          also when we have not found a specific problem. We may act without notice where we think it is
          needed. Nothing here removes rights the law gives you.
        </p>
      </section>

      <section>
        <h2>Disclaimer and liability</h2>
        <p>
          The service is provided &ldquo;as is&rdquo;, without warranties of any kind. To the
          extent the law allows, we are not liable for indirect or consequential losses, or for
          loss of data.
        </p>
      </section>

      <section>
        <h2>Changes and termination</h2>
        <p>
          We may update these terms, and we may suspend or close accounts as described in &ldquo;Our
          right to act&rdquo;. If we make material changes, we will update the date at the top of this
          page.
        </p>
      </section>

      <section>
        <h2>Contact</h2>
        <p>
          Questions about these terms: <LegalContact />.
        </p>
      </section>
    </LegalPage>
  );
};

export default TermsPage;
