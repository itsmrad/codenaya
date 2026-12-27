# Deployment

Production setup for the Next.js host, Convex, Clerk, E2B (plus optional sandbox fallbacks) and Inngest. Variable names and where each one is read are listed in [`.env.example`](../.env.example) and [docs/DEVELOPMENT.md](DEVELOPMENT.md#environment--secrets).

1. **Next.js host env.** Set every Required `[Next]` variable from the Infisical `prod` environment, plus `NEXT_PUBLIC_APP_URL` (or `INTEGRATIONS_REDIRECT_URI`) for the real domain. Use a separate `CODENAYA_LOCAL_KEK` for each environment. Credentials sealed with one key cannot be opened with another, so each key stays with its environment's data; a mismatch surfaces as a decryption error, not a config error. Lose a key and the credentials sealed with it are unrecoverable — keep a copy of each in a password manager.
2. **Convex env.** On the production deployment, set `CLERK_JWT_ISSUER_DOMAIN` (the production Clerk instance), `CLERK_WEBHOOK_SECRET` (step 4) and `CODENAYA_CONVEX_INTERNAL_KEY` (same value as the host). Optional: `WEB_PUSH_PUBLIC_KEY` and `WEB_PUSH_PRIVATE_KEY` switch on alerts while Codenaya is closed; `.env.example` has the command that makes a pair. Keep the pair: a new one silences every device until its owner opens Codenaya again.
3. **Convex deploy + backfill.** Deploy functions and schema with `npx convex deploy --cmd 'npm run build'` (needs `CONVEX_DEPLOY_KEY`; keep `npm run build` as plain `next build`). After the first deploy, backfill the landing-page project counter once: `npx convex run --prod stats:backfillProjectsBuilt '{}'`.
4. **Clerk webhook.** In the production Clerk instance, add a webhook to `https://<prod-deployment>.convex.site/clerk-users-webhook` with events `user.created`, `user.updated`, `user.deleted`; put its signing secret in Convex as `CLERK_WEBHOOK_SECRET`. Enable "Delete account" under User & authentication > Account settings.
5. **E2B template.** Run `npm run e2b:template` with the production `E2B_API_KEY` and optional `E2B_TEMPLATE` (build and app default: `codenaya-node22`); set the same name on the host if customized. When unset the app warns and uses `codenaya-node22`; a missing template fails sandbox creation with E2B's not-found error. The template also warms the npm cache for the Next.js starter (ADR 0014); rebuild it when either starter's package.json changes. **Blaxel (only when listed, see below):** set `BL_API_KEY`, `BL_WORKSPACE`, optional `BL_REGION` (default `us-was-1`) and `BLAXEL_IMAGE` (default `codenaya-node22`) on the host, and build the image with `npm run blaxel:template` using the same values; rebuild it with the E2B template.
6. **Inngest Cloud.** Set `INNGEST_EVENT_KEY` and `INNGEST_SIGNING_KEY` on the host, leave `INNGEST_DEV` unset, and sync the app at `https://<your-domain>/api/inngest` (the Inngest Vercel integration does both automatically).

7. **Priced platform catalog before traffic.** Configure Convex `ADMIN_EMAIL` for the admin’s verified Clerk email (optionally pin `ADMIN_USER_ID` to their Clerk user ID), then sign in and save the platform catalog through `/admin` with provider routes and real pricing for the default, Auto and swarm worker models. Configure a priced utility route, or let titles fall back to the priced coding model. Production enforces credit gates automatically and rejects unpriced agent routes with `model_pricing_unavailable`; the environment-only fallback catalog has no prices and is insufficient for platform agent traffic. BYOK remains independent.

## After every production deploy

A restored build cache once served the previous release's `globals.css` under the new
pages, with a green build. So compare the CSS the site serves with the released commit:

```sh
SITE=https://<your-domain>
grep -m1 -- '--background:' src/app/globals.css   # what was released
for css in $(curl -s "$SITE/" | grep -o '/_next/static/[^"]*\.css' | sort -u); do
  curl -s "$SITE$css" | grep -o -- '--background:[^;}]*'
done
```

The value must be among those served. If this release changed other tokens or fonts
(`git diff <previous release> -- src/app/globals.css`), look for one of those the same
way: a token that did not change proves nothing. Then look at the landing page once in a
browser. If the CSS is old, build the same commit again without the cache:
`vercel redeploy <deployment-url> --environment production` did that when it happened (in
the dashboard: Redeploy, without the existing Build Cache). Then check again.

## Rolling back

**Roll back the web app only. Leave Convex as it is, then sync Inngest again.**

Don't roll back with a `git revert` that touches `convex/`, and don't rebuild an older
commit. The production build runs `convex deploy`, and by then rows hold fields the older
schema doesn't know, so its schema check fails and nothing is deployed. An older schema
that did pass would delete the indexes added since.

1. In Vercel, use Instant Rollback on the last good production deployment
   (`vercel rollback <deployment-url>`). It serves the finished build again, without
   building or touching Convex. On the Hobby plan only the previous one can be chosen. This works because Convex changes are additive: the older
   web app keeps working with the newer functions and schema.
2. Sync `https://<your-domain>/api/inngest` again in Inngest, so it runs the functions the
   older build has.
3. Check the CSS as above, sign in, and open a project.
4. Fix the problem in a new commit that keeps every table, field and index of the
   released schema, and release that. A fault in Convex itself is fixed the same way,
   forward.
5. After a rollback Vercel no longer moves the domain to new production builds by itself.
   Promote the fixed deployment (`vercel promote <deployment-url>`), then sync Inngest and
   check the CSS once more.

## Sandbox provider selection

`SANDBOX_PROVIDER` defaults to `e2b`; `SANDBOX_PROVIDER_FALLBACKS` is an
ordered comma list, empty by default. The supported ids are `e2b` (`E2B_API_KEY`)
and `blaxel` (`BL_API_KEY` and `BL_WORKSPACE`). With no fallbacks, the primary is
used as is: without all of its keys every create fails with a config error. With
fallbacks set, a provider without all of its keys is skipped, the primary too. Unknown ids are ignored with a warning that never
includes environment values. Session lifetime is bounded by one hour and the
provider's `maxSessionMs`.

With fallbacks set, a preview boot (share previews included) that hits a rate
limit, a quota or a config error continues on the next provider (at most two per
boot), and the failed one cools down for 10 minutes. A timeout does that only on
its second boot in a row. The per-user cap, project kills and sandbox lookups span
every configured provider. The agent paths (check-build, build repair, swarm
worker sandboxes) follow the same selection. Do not turn on
`SWARM_WORKER_SANDBOXES` yet: the cleanup of a cancelled swarm run's snapshot has
not been tried on a real provider.

**Blaxel keys (runbook).** Set `BL_*` on a host only where Blaxel is meant to be
live: with its keys set, Blaxel is in the cap, kill and lookup fan-out even when it
is not in the fallbacks (failures there are bounded as described below). To take
Blaxel out entirely, remove the `BL_*` keys; removing it from
`SANDBOX_PROVIDER_FALLBACKS` only stops creates on it. Removing the keys while a
share preview runs on Blaxel makes that share link error until its lease ends.
A project whose Blaxel preview held environment secrets cannot start another preview
with secrets until that sandbox is past its maximum life (one hour, plus five
minutes of margin); the next sweep or boot then clears it.

Intended production order: `SANDBOX_PROVIDER_FALLBACKS=blaxel,daytona`, with
Daytona last resort only. Because a boot tries at most two providers, Daytona is
reached only while E2B or Blaxel is cooling down. Below Daytona Tier 3, its
previews show a warning page the preview iframe cannot skip, and outbound traffic
is limited to an allowlist. Until a Daytona adapter is registered, `daytona` is
ignored with the warning above.

A provider with its keys set is listed by the cap, project kill and preview lookup
even when it is not in `SANDBOX_PROVIDER_FALLBACKS`. Each non-primary list gets 5 s.
If it fails or times out, that provider goes into the ten-minute failover cooldown.
The kill and the lookup skip it. The cap skips a fallback only while it is cooling
down, and always skips a provider that is neither the primary nor a fallback. The
primary still fails closed. A non-primary kill or inspect that fails is treated
the same way. The cooldown is per server instance (per warm function on Vercel):
each instance learns about an outage on its own, a cold start begins with nothing
cooling, and every failure restarts the ten minutes, so the cap skip lasts as long
as the outage. Accepted risk: during such an outage a user can go over the 3-preview
cap by the sandboxes they have on the failing provider (at most 3, each live at most
one hour), and a hanging fallback adds about 5 s to every preview lookup (ADR 0015,
"Fan-out resilience"). To take a provider out during an outage, remove its keys,
not just its fallback entry.

## Paused previews

Off by default. With `SANDBOX_PAUSE_PREVIEWS=true` (Next and Inngest read the same variable)
a preview is paused when its owner leaves it, and woken when they open it again, instead of
killed and built from nothing. Before you turn it on, check what your E2B plan charges for
paused sandboxes: nobody has confirmed that yet.

- **What is kept.** At most 3 paused previews per user and 1 per project; the oldest goes
  first. After 7 days the 5-minute sweep (`sweep-revoked-runtimes`) kills them. So does a
  Restart, a change of the project's environment variables and deleting the project.
- **Secrets.** A paused sandbox is the whole machine on E2B's disk, memory included. That
  holds the project's `.env` with its secret values, for up to 7 days.
- **What is not paused.** Previews on Blaxel, on a user's own sandbox account, share previews,
  and the sandboxes the agent uses for its own checks are killed as before.
- **Limits.** A woken preview counts against the 3 running ones. When a wake fails, the
  preview starts from nothing, without an error.
- **Turning it off.** Set it to anything else and redeploy: the next sweeps kill every paused
  preview. Keep `E2B_API_KEY` set until then, since a paused sandbox never ends on its own.

## Agent machines

Off by default. With `AGENT_MACHINES=true` (Next and Inngest read the same variable) a user can set up a
private machine for a project under Settings > AI providers and sign in to Claude Code there with their own account
([ADR 0026](adr/0026-agent-machines.md)). Chats don't run on it yet.

- **Before you turn it on.** Anthropic's Agent SDK docs ask for its approval before a product built on the SDK offers
  claude.ai login. Get that first, and accept its Commercial Terms.
- **What it needs.** `E2B_API_KEY` and the usual template. There is no template of its own to build.
- **What it costs.** The sandbox time is yours: up to 3 machines per user, each awake for at most 10 minutes after it was
  opened. Asleep they cost no compute; check what your plan charges for storage. They share your E2B concurrency
  limit with the previews.
- **Who can reach a sign-in.** Whoever holds `E2B_API_KEY` can open a machine as root. Treat the key like the sign-ins themselves.
- **Check it with a real sign-in, on a local server.** `npm run check:claude-connectors -- http://localhost:3000/projects/<id>` shows
  whether Claude Code leaves out the mail and documents connected to that Claude account. It sends no prompt and prints only numbers.
- **Turning it off.** Set it to anything else and redeploy: the next sweeps delete every machine and the sign-in on it. Keep
  `E2B_API_KEY` set until then.

## Pinned pages

Off by default. With `PINNED_PAGES_ENABLED=true` a user can pin up to 5 pages of a project,
and Codenaya keeps a picture of each. After every run that changed files and whose build passed, a
job compares the pages with their pictures, and the chat says which look different. The variable is
read when the app is built, so set it and deploy again. Users pay no credits for it, so the sandbox
time is yours: decide on that first.

- **What it costs.** Each picture, and each comparison of all pages after a run, is one new
  sandbox that installs and builds the app, for at most 4 minutes. One user gets 10 an hour, both
  kinds together, per server instance. One of each kind runs at a time.
  Unpinning a page or deleting the project stops a running one within seconds.
- **What the sandbox gets.** The project's files, without its environment variables. A page that
  needs them, or a sign-in, is pictured without.
- **What counts as different.** At least 1 % of the most changed screenful, counted in tiles of 40 px.
  A button in another colour, a moved block or a longer page is noticed. One changed word is not: it
  can't be told from a date or a counter. A page that shows something else at each visit is always different.
- **It never changes a run.** The job starts after the run has ended. If it fails, or a newer run,
  a restore or a GitHub pull changed the files first, the chat says that nothing was compared.
- **Where pictures are.** In Convex storage, shown to the project's owner only. They go with the
  pin, the project or the account. Only the newest differing picture of each page is kept, beside the
  pinned one; older runs keep their words.
- **Turning it off.** The button goes, and no more pictures are taken or compared. Pins that exist stay stored.

TODO (privacy): update the subprocessor list BEFORE shipping any non-E2B adapter;
the privacy page currently names E2B, and sandbox env secrets reach the provider.
