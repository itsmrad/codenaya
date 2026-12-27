import type { Metadata } from "next";

import { LegalContact, LegalEmail, LegalPage } from "@/components/legal-page";
import { BILLING_RECORD_RETENTION_MONTHS } from "@/features/billing/retention";

export const metadata: Metadata = {
  title: "Privacy Policy — Codenaya",
  description: "What data Codenaya stores, which services process it, and how to reach us.",
};

// Public: Google OAuth consent and Clerk production need a reachable privacy URL.
const PrivacyPage = () => {
  return (
    <LegalPage title="Privacy Policy" lastUpdated="December 24, 2026">
      <section>
        <p>
          This policy explains what Codenaya (&ldquo;we&rdquo;, &ldquo;us&rdquo;) collects when you
          use the Codenaya browser IDE, why, and who processes it on our behalf.
        </p>
      </section>

      <section>
        <h2>Data we store</h2>
        <ul>
          <li>
            <strong>Account details</strong> — your name, email address and avatar, managed by our
            authentication provider, Clerk. If you sign in with a provider such as Google, we receive the
            basic profile those providers share.
          </li>
          <li>
            <strong>Projects and conversations</strong> — your project files, chat messages with
            the AI agent, skills, settings and showcase entries, stored in our database on Convex.
          </li>
          <li>
            <strong>Secrets</strong> — environment variables marked secret, integration tokens
            and the access to a ChatGPT account you connected are encrypted before they are stored.
          </li>
          <li>
            <strong>Billing records</strong> — if you start a purchase: what you bought, amounts, dates,
            the status of payments, subscriptions, refunds and disputes, and the matching Dodo Payments
            reference numbers. We do not store your card details.
          </li>
        </ul>
        <p className="mt-3">
          We may look at your account activity, projects, conversations and billing records to detect,
          investigate and prevent fraud, abuse, security problems or breaches of our terms, and to
          decide whether to act on an account.
        </p>
      </section>

      <section>
        <h2>AI providers</h2>
        <p>
          Prompts, chat history and the project files the agent needs are sent to OpenRouter, which
          routes them to the model you choose. If you bring your own API key (BYOK), the key is
          encrypted at rest and only decrypted on the server to call that provider for you.
        </p>
        <p className="mt-3">
          If you connect your ChatGPT account, we store its email address, its account ID, the list of its
          models and the access OpenAI gives us, encrypted. Runs on it send the same content to OpenAI under
          your account, where OpenAI&apos;s terms and your ChatGPT settings apply. Disconnecting deletes all
          of it and asks OpenAI to end the access.
        </p>
      </section>

      <section>
        <h2>Sandboxes</h2>
        <p>
          Live previews and the terminal run your project code in isolated sandboxes hosted by one
          of our sandbox providers (E2B or Blaxel). Sandboxes are temporary and are shut down when
          they are no longer in use.
        </p>
      </section>

      <section>
        <h2>Payments</h2>
        <p>
          Dodo Payments processes payments for us as merchant of record. When you start a purchase, we
          send it your name (or your username, or the first part of your email address, if you have not
          set a name), your email address, the product you chose and a reference number for the purchase.
          You enter your payment details on Dodo Payments&apos; own checkout page, and it handles them
          under its{" "}
          <a href="https://dodopayments.com/legal/privacy-policy" target="_blank" rel="noopener noreferrer">
            privacy policy
          </a>
          .
        </p>
      </section>

      <section>
        <h2>Billing records after you delete your account</h2>
        <p>
          We keep billing records for {BILLING_RECORD_RETENTION_MONTHS} months after your account is
          deleted, then delete them. If a payment, refund, dispute or cancellation is still unresolved
          at that point, we keep them until it is settled. Dodo Payments keeps its own records.
        </p>
      </section>

      <section>
        <h2>Other service providers</h2>
        <ul>
          <li>Sentry, to record errors so we can fix them.</li>
          <li>Convex, for the database and, when streamed replies are on, those model calls. It makes every call on a ChatGPT plan.</li>
          <li>
            Inngest, to run the agent&apos;s jobs. Unless streamed replies are on, it also makes the model
            calls. It receives your prompts, chat history, the project files the agent needs, the results of
            the tools it runs (including data from services you connected) and the replies, with your account
            ID and the API key for the AI provider being called, including your own key if you added one.
            When streamed replies are on, Convex makes those model calls, and Inngest still receives the
            request and the reply. The access to a ChatGPT account reaches Inngest only encrypted.
          </li>
          <li>
            Vercel, to host the web app and measure its traffic. Requests to the web app, including your
            messages, pass through it, and Vercel Analytics records which pages are viewed. If you connect your
            own Vercel account to publish an app, we send the app&apos;s files and the variables you choose to that account.
          </li>
          <li>GitHub, only when you import from or export to a repository.</li>
        </ul>
        <p className="mt-3">We do not sell your personal data.</p>
      </section>

      <section>
        <h2>Your choices</h2>
        <p>
          You can delete projects and stored keys, and disconnect ChatGPT, from the app at any time. To delete your account
          or request a copy of your data, email us at <LegalEmail />.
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

export default PrivacyPage;
