# Deployment

Production setup for the Next.js host, Convex, Clerk, E2B and Inngest. Variable names and where each one is read are listed in [`.env.example`](../.env.example) and [docs/DEVELOPMENT.md](DEVELOPMENT.md#environment--secrets).

1. **Next.js host env.** Set every Required `[Next]` variable from the Infisical `prod` environment, plus `NEXT_PUBLIC_APP_URL` (or `INTEGRATIONS_REDIRECT_URI`) for the real domain. Use the same `CODENAYA_LOCAL_KEK` as every other environment, or stored credentials cannot be decrypted.
2. **Convex env.** On the production deployment, set `CLERK_JWT_ISSUER_DOMAIN` (the production Clerk instance), `CLERK_WEBHOOK_SECRET` (step 4) and `CODENAYA_CONVEX_INTERNAL_KEY` (same value as the host).
3. **Convex deploy + backfill.** Deploy functions and schema with `npx convex deploy --cmd 'npm run build'` (needs `CONVEX_DEPLOY_KEY`; keep `npm run build` as plain `next build`). After the first deploy, backfill the landing-page project counter once: `npx convex run --prod stats:backfillProjectsBuilt '{}'`.
4. **Clerk webhook.** In the production Clerk instance, add a webhook to `https://<prod-deployment>.convex.site/clerk-users-webhook` with events `user.created`, `user.updated`, `user.deleted`; put its signing secret in Convex as `CLERK_WEBHOOK_SECRET`. Enable "Delete account" under User & authentication > Account settings.
5. **E2B template.** Run `npm run e2b:template` with the production `E2B_API_KEY` and optional `E2B_TEMPLATE` (build and app default: `codenaya-node22`); set the same name on the host if customized. When unset the app warns and uses `codenaya-node22`; a missing template fails sandbox creation with E2B's not-found error. The template also warms the npm cache for the Next.js starter (ADR 0014); rebuild it when either starter's package.json changes.
6. **Inngest Cloud.** Set `INNGEST_EVENT_KEY` and `INNGEST_SIGNING_KEY` on the host, leave `INNGEST_DEV` unset, and sync the app at `https://<your-domain>/api/inngest` (the Inngest Vercel integration does both automatically).

7. **Priced platform catalog before traffic.** Configure Convex `ADMIN_EMAIL` for the admin’s verified Clerk email (optionally pin `ADMIN_USER_ID` to their Clerk user ID), then sign in and save the platform catalog through `/admin` with provider routes and real pricing for the default, Auto and swarm worker models. Configure a priced utility route, or let titles fall back to the priced coding model. Production enforces credit gates automatically and rejects unpriced agent routes with `model_pricing_unavailable`; the environment-only fallback catalog has no prices and is insufficient for platform agent traffic. BYOK remains independent.

## Sandbox provider selection (PR3a groundwork)

`SANDBOX_PROVIDER` defaults to `e2b`; `SANDBOX_PROVIDER_FALLBACKS` is an
ordered comma list, empty by default. Only `e2b` is supported today. Providers
without their key (`E2B_API_KEY`) are skipped. Unknown ids are ignored with a
warning that never includes environment values. These helpers are **not wired**
into boot, cap or cleanup paths until PR3b; setting these variables has no effect yet.
Session lifetime is bounded by one hour and the provider's `maxSessionMs`.

A provider with its keys set is listed by the cap, project kill and preview lookup
even when it is not in `SANDBOX_PROVIDER_FALLBACKS`. Each non-primary list gets 5 s.
If it fails or times out, that provider goes into the ten-minute failover cooldown.
The kill and the lookup skip it, and the cap skips it while it is cooling down. The
primary still fails closed. A non-primary kill or inspect that fails is treated
the same way. The cooldown is per server instance (per warm function on Vercel):
each instance learns about an outage on its own, a cold start begins with nothing
cooling, and every failure restarts the ten minutes, so the cap skip lasts as long
as the outage. Accepted risk: during such an outage a user can go over the 3-preview
cap by the sandboxes they have on the failing provider (at most 3, each live at most
one hour), and a hanging fallback adds about 5 s to every preview lookup (ADR 0015,
"Fan-out resilience"). To take a provider out during an outage, remove its keys,
not just its fallback entry.

TODO (privacy): update the subprocessor list BEFORE shipping any non-E2B adapter;
the privacy page currently names E2B, and sandbox env secrets reach the provider.
