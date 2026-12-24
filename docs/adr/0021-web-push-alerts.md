# 0021. Alerts while Codenaya is closed: web push, sent from Convex

- Status: Accepted
- Date: 2026-12-24
- Related: ADR 0001 (ownership checks), ADR 0017 (bots)

## Context

Notifications were made by an open tab, so a long run or a bot could not reach
its owner once the page was closed. Web push reaches a browser through its
maker's push service (Google, Mozilla, Apple, Microsoft): our server posts an
encrypted message to an address the browser gave us, and a service worker shows it.

## Decision

- One row per browser in `pushSubscriptions`, at most ten per person, with one
  flag per kind: needs you, finished, failed. Off until a click in Settings.
- `scheduleAlert` runs in the transaction that ends a run (`endRun`) or stores a
  question (`createMcpApproval`, `runQuestions.create`) or ends a chat's wait (`chatWaits.end`, ADR 0023), so an alert goes out once or not at all. A
  cancelled run sends none, nor does a bot's run with nothing to report. A build nobody could check counts as finished.
  A wait has its own text and goes to the devices that want "finished".
- `pushSend.ts` encrypts (RFC 8291) and signs (RFC 8292) with `node:crypto`, in
  a `"use node"` action: this needs ECDH, which we don't count on in Convex's own runtime.
- The address comes from a browser, so it must belong to one of the four known
  services, when it is saved and again before each request. No redirects, 10 s limit.
- Whoever turns alerts on in a browser takes its row over from the user before,
  but only with both of the browser's keys. Sign-out ends the subscription.
- The text is fixed per kind and never holds anything from the project.
- `public/sw.js` has no fetch handler and no cache.
- While alerts are on, the tab makes no notification of its own on that device.
- `WEB_PUSH_PUBLIC_KEY` and `WEB_PUSH_PRIVATE_KEY` on Convex switch the feature
  on. Without both it sends nothing and Settings doesn't mention it.

## Alternatives considered

- **The `web-push` package.** About 60 lines of platform crypto do the same, and
  the RFC's test vector checks them.
- **Sending from Inngest.** Runs also end in Convex (the lost-run cron), and a
  send outside the transaction can be lost or repeated.
- **Email.** Needs a paid service, and is slow for a question that lapses in 15 minutes.

## Consequences

- No retries: an alert a push service refuses with an error is lost. A 404 or
  410 deletes the row.
- New keys end all subscriptions. Each comes back when its owner next opens Codenaya.
- After sign-out the row stays until the next alert finds it dead.
- Safari shows alerts also while Codenaya is on screen: it withdraws the
  permission of a site that receives a push and shows nothing.
- iPhones and iPads need the site on the Home Screen, hence the web manifest. It
  also makes other browsers offer to install Codenaya.
