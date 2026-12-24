# 0015. Sandbox provider seam

- Status: Accepted
- Date: 2026-11-15
- Related: [ADR 0003](0003-e2b-node22-preview-template.md), [ADR 0001](0001-convex-backend-and-ownership-checks.md)

## Context

Every cloud preview, `checkBuild`, build repair and swarm worker sandbox calls the
`e2b` SDK directly, from about ten files (`project-sandbox.ts`, `api/sandbox/route.ts`,
`api/sandbox/[sandboxId]/route.ts`, `sandbox-registry.ts`, `dev-server.ts`,
`check-build.ts`, `build-repair.ts`, `sandbox-repair.ts`, `swarm-sandbox.ts`). We want
to be able to move to another vendor or fail over to one
without rewriting those paths again. Two things the code relies on are
security- or correctness-critical and must survive any vendor:

- **Ownership lives in sandbox metadata.** `getOwnedSandbox` connects and checks
  `getInfo().metadata.userId`; the per-user cap, the warm-preview lookup and swarm and
  repair cleanup list sandboxes by metadata. Convex stores no sandbox rows.
- **The client round-trips the sandbox id** (DELETE, PATCH sync, `resumeSandboxId`),
  so the id must say which vendor holds the sandbox.

## Decision

All sandbox access goes through `src/features/sandbox-preview/server/provider/`:

- `types.ts`: `SandboxProvider` (`create`, `connect`, `list`, `kill`, optional
  `snapshot`/`createFromSnapshot`/`deleteSnapshot`, `maxSessionMs`) and `Sandbox`
  (`run`, `start`, `writeFiles`, `readFile`, `previewUrl`, `info`, `kill`), plus
  `SandboxConfigError`, `SandboxRateLimitError` and `SandboxTimeoutError`.
  - `run` resolves with `{ exitCode, stdout, stderr }`; a non-zero exit is not an error.
  - `start` runs a command in the background with no time limit and resolves with its pid.
  - `list` returns running sandboxes only, one page, with `metadata` and `endAt`.
  - Every call takes `requestTimeoutMs`, so callers keep bounding each request by
    their remaining budget.
- `e2b.ts` is the only file that imports the `e2b` SDK to run sandboxes (building templates in a
  user's account also needs it, see "Accounts"). It maps
  `AuthenticationError`, `RateLimitError` and `TimeoutError` to the seam's errors
  (message kept, vendor error as `cause`) and turns `CommandExitError` into a result.
- `helpers.ts` holds what can be written once over `run`: `listProcesses` (read from
  `/proc`, with the full environment and the parent pid), `killTree`, `exists`, `remove`.
- `ids.ts`: the public id is `<provider>:<nativeId>`. An unprefixed id is E2B's, so
  previews opened before the rollout keep working. A prefix must be a known
  `ProviderId` and the native id must match `[A-Za-z0-9_-]{1,128}`; anything else is
  rejected before it reaches a vendor.
- `registry.ts`: `getProvider(id)` and `getDefaultProvider()`. A provider whose key is
  unset throws `SandboxConfigError`, so it stays dark until configured.

**Ownership rule.** Every adapter must store `userId` (and `projectId` where the caller
sets it) as metadata or labels at create time and return it from `info()` and `list()`.
`getOwnedSandbox` routes by the id's prefix and then still checks
`info().metadata.userId`. The prefix only says where to look; it never proves who owns
the sandbox. A vendor that cannot store or filter labels needs a Convex sandbox
registry before it gets an adapter.

## Alternatives considered

- **Keep calling `e2b` directly and swap the SDK later.** Every swap would touch the
  same ten files again, and failover would be impossible.
- **The handoff's `caps.snapshots` / `caps.labelQuery` flags.** Optional methods say the
  same thing and the type checker enforces them, so a flag can't disagree with the
  adapter. Label queries are required by the ownership rule, not a capability.
- **`listProcesses` per adapter (E2B `commands.list`).** It works only on vendors with
  a process API. `/proc` works on every Linux sandbox. Unlike `commands.list` it shows
  children too, so a marked command tree is found as the marked process whose parent is
  not marked.
- **Left out until something calls it:** pause/resume, `commands.kill(pid)` (`killTree`
  replaces it), `makeDir` (folded into `writeFiles`), template building (a per-vendor
  script, not a runtime call), env-based selection and failover.

## Consequences

- Rollout, one concern per PR:
  - **PR1a** (this ADR): the seam, the E2B adapter and tests. No call site changes.
  - **PR1b**: the preview paths (`project-sandbox.ts`, both sandbox routes,
    `sandbox-registry.ts`, `dev-server.ts`) move onto the seam, with their mocked tests
    and prefixed public ids. `isPortOpen` and the `SANDBOX_TEMPLATE` default move into
    the seam then.
  - **PR2**: the agent paths (`check-build`, `build-repair`, `sandbox-repair`,
    `swarm-sandbox`). The swarm's envd-version gate before a snapshot stays E2B-specific.
  - **PR3**: `SANDBOX_PROVIDER` / `SANDBOX_PROVIDER_FALLBACKS`, failover with a cooldown,
    and the cap and cleanup fanned out over every enabled provider.
- Until PR1b and PR2 land, the seam is unused and both styles exist side by side.
- PR1a is tested only against a mocked `e2b` SDK. The `/proc` listing script was run
  in a local Linux shell, not in an E2B sandbox. PR1b's preview e2e specs
  (`e2e/preview-e2b-*`) are the first run against the real service.
- A new vendor means a new adapter, an image build script and per-vendor e2e secrets.
  Each vendor also becomes a subprocessor for the `.env` secrets written into its sandboxes.

## PR2 status

`check-build.ts`, `build-repair.ts`, `sandbox-repair.ts` and `swarm-sandbox.ts` now
reach sandboxes only through the seam (`getDefaultProviderOrNull()`, `provider.create`,
`list`, `connect`, `kill`, the snapshot methods, and `run`/`writeFiles`/`readFile` plus
`runOrThrow`, `exists` and `remove` from `helpers.ts`). Metadata is unchanged:
`purpose`, `projectId`, `runId` and `messageId`, and `userId` on the warm-preview lookup.
The swarm stays off by default and needs a provider with all three snapshot methods.

`e2bHandleOf(sandbox)` (in `e2b.ts`) hands back the raw E2B handle in two places only:
- **The warm preview in `check-build.ts`.** The install poll uses `commands.list` and
  `findPreviewDevServer`/`restartDevServerIfDown` from `dev-server.ts`, all of which are
  typed to the E2B handle until PR1b moves `dev-server.ts`. Their E2B timeout handling
  is unchanged.
- **The swarm's envd-version gate** before a snapshot.

Seam errors replace E2B's on these paths, so the `[check-build] unfinished` log now
names `SandboxTimeoutError` rather than `TimeoutError`. The E2B adapter's `snapshot`
calls the sandbox's own `createSnapshot`. Coverage is still the mocked `e2b` SDK and
the agent e2e specs; there has been no live run.

## PR3a status / selection and failover

PR3a adds request-time env parsing, pure selection, process-local cooldowns and
list/count fanout helpers under `provider/`, without changing any call sites.
PR3b wires these after PR1b and PR2. Selection prefers the last live provider only
when enabled, configured and healthy; empty fallbacks keep a single candidate.
Config/auth and rate/quota failures cool down immediately for ten minutes; other
create failures count as transient across boots, cooling down after two consecutive
failures. Success or cooldown expiry resets the counter. There is no same-provider
create retry (an ambiguous failure may already have created a sandbox), and at most
one failover per boot. The original first error is rethrown unchanged if creation
fails. An injected notice callback exposes the switch for future terminal wiring.
Fanout includes enabled providers even during create cooldowns, carries provider ids
for cleanup routing, and propagates the primary's list errors so a cap cannot undercount
silently. A non-primary provider's list is tolerated as described under "Fan-out
resilience" below.
Use the existing seam's `maxSessionMs` to cap lifetime at one hour.

TODO (privacy): update the subprocessor list BEFORE any non-E2B adapter ships;
the privacy page currently names E2B.

## PR1b status

The preview server paths now go through the seam:
- `project-sandbox.ts` (the per-user cap, the project kill, and stopping a resumed boot's commands)
- both sandbox routes
- `sandbox-registry.ts`
- `dev-server.ts` and `recover-esbuild.ts`

`getOwnedSandbox` parses the client's id with `parsePublicSandboxIdOrNull`. It returns
null for a malformed id or an unknown prefix, without connecting. Otherwise it connects
through `getProvider(prefix)` and still checks `info().metadata.userId`. E2B ids stay
unprefixed in responses until PR3b.

Two optional `Sandbox` methods were added, both kept as they behave today:
- **`listCommands`** (E2B: `commands.list`) returns envd-started command roots with the
  envs exactly as passed at start. The dev server marker (`CODENAYA_DEV_COMMAND`)
  and its restart rely on that, so a restart passes the same envs it was started with.
  A provider without it falls back to the `/proc` view from `listProcesses`. That view
  includes children and each process's whole inherited environment, so a restart from
  it would pass more envs than the start did. No adapter uses the fallback yet.
- **`killCommand`** (E2B: `commands.kill`) is only the fallback when the kill-tree
  `run` itself fails while stopping a resumed boot's commands (#486).

`findPreviewDevServer` and `restartDevServerIfDown` still accept the raw E2B handle that
`check-build.ts` passes; PR2b drops that shim and `e2bHandleOf`. `createProjectSandbox`,
`writeProjectFiles` and `SANDBOX_TEMPLATE` stay until the agent paths stop importing them.

## PR2b status

`e2bHandleOf` and the `asSeam` shim are gone: `check-build.ts` and `dev-server.ts`
take only the seam's `Sandbox`.
- **Swarm envd gate:** it now reads `SandboxInfo.canSnapshot`, which E2B sets from the
  template's envd version.
- **Dead code removed:** `createProjectSandbox` and `writeProjectFiles`.
  `SANDBOX_TEMPLATE` derives from `DEFAULT_E2B_TEMPLATE` in `e2b.ts`.
- **`runOrThrow`** throws `SandboxExitError`, with E2B's "exit status N" message and the result.
- **`exists`** also counts a dangling symlink, like E2B's `files.exists`.

`check-build.ts` still imports E2B's `SandboxError`: an aborted request arrives unmapped.

## PR3b status

**Still E2B-only.** `PROVIDER_IDS` is `["e2b"]`, and there is no other provider's
adapter. With one provider, the only thing that differs is that a missing E2B key now
gets the unknown-id answer instead of an error. Ids, cap counts, kills and creates are
as before. The privacy page and SECURITY.md subprocessor text must change **before**
any non-E2B adapter is enabled.

The boot path is wired for more than one provider:
- **Create.** `createSandbox` makes one create on `SANDBOX_PROVIDER` when
  `SANDBOX_PROVIDER_FALLBACKS` is empty, with no cooldown. Otherwise it goes through
  `createWithFailover` with a process-local cooldown, and prints the failover notice
  to the boot terminal.
- **Cap and kill.** The per-user cap and the project kill fan out over every
  configured provider (`listAll`, with the same per-provider `limit`).
- **Fan-out resilience.** A provider counts as configured once its keys are set,
  listed in `SANDBOX_PROVIDER_FALLBACKS` or not, so the cap, the project kill and the
  owner preview lookup all list on it. In those fan-outs (`listAll` with a policy from
  `fanoutHealth`), each non-primary provider's `list` gets 5 s (`requestTimeoutMs` and
  an outer deadline). If it fails or times out, it goes into the failover cooldown, so
  creates skip it too. Then:
  - the project kill and the preview lookup skip it and log the provider id. Killing
    is best effort; that provider's sandboxes expire on their TTL. The same holds when
    it lists a sandbox but then fails: a non-primary `kill` gets 5 s and a failure is
    logged and cools the provider (its id is not reported as killed), and a
    non-primary `inspect` error reads as "no preview";
  - the cap skips a fallback only while it is cooling down, and otherwise fails closed.
    A boot with a project runs the kill first, which already cools a failing provider,
    so only a project-less boot can fail on a failure not yet seen. A provider that is
    neither the primary nor a fallback cannot host new sandboxes, so the cap always
    skips it;
  - the primary (`SANDBOX_PROVIDER`, E2B by default) always fails closed, as before.

  **Accepted risk: bounded over-cap.** While a non-primary provider's list is failing,
  a user can go over the `MAX_LIVE_SANDBOXES` cap by however many live sandboxes they
  have on that provider (at most the cap). Each of those sandboxes lives at most one
  hour. Each failure restarts the ten-minute cooldown, so the cap skip lasts as long as
  the outage does. The excess stays bounded by the user's live sandboxes on that
  provider (at most 3, each at most one hour), since creates skip a cooling provider.
  The cooldown is per server instance (per warm function on Vercel): each instance
  learns about an outage on its own, and a cold start begins with nothing cooling.
  Cooling providers are still listed, so a hanging fallback adds about 5 s to every
  preview lookup and up to 10 s to every new boot (kill, then cap) for the whole
  outage. To drop a provider from the fan-out entirely, remove its keys; removing it
  from `SANDBOX_PROVIDER_FALLBACKS` only stops creates on it.
- **Public ids.** The client gets E2B's id unprefixed unless fallbacks are set
  (`clientSandboxId`). An unprefixed id always means E2B, even when E2B isn't first.
- **Lookup.** The cache and the install queues key every id canonically
  (`<provider>:<id>`). `getOwnedSandbox` connects only on a configured provider and
  answers `null` otherwise, the same as for an unknown id, so nothing can probe which
  providers exist. The `info().metadata.userId` owner check is unchanged.
- **`/proc` fallback.** `listCommands`' fallback keeps only tree roots and never PID 1.

Not yet: there is no sticky provider per project.

## Agent paths: check-build

`checkBuild` takes a `SandboxPool` (`getSandboxPool` in `registry.ts`): the configured
providers, `fanoutHealth` and `createSandbox`.
- **Warm.** The owner's preview is looked up with `listAll` over every configured
  provider, with the preview lookup's policy (a failing non-primary provider is skipped
  and cooled). The build connects through the provider that listed the preview.
  The `endAt` rule and the `{userId, projectId}` check are unchanged.
- **Cold.** It creates through `createSandbox`, so failover and its cooldown apply. It
  passes no image, so each adapter uses its own default. The kill is the handle's
  own, so it goes to the provider that made the sandbox.
- **E2B only.** With one provider and no fallbacks, the calls are what they were: one
  list, one connect or one create, and one kill.

## Agent paths: swarm

Worker sandboxes take the same `SandboxPool`. The foundation runs on the primary
provider when it implements snapshots, with no failover, and each worker on the
provider that made the snapshot: the stored snapshot id names it (`blaxel:<id>`;
E2B's stays bare). Cleanup kills on every configured provider, then deletes the
snapshot where it lives.

**Do not turn on `SWARM_WORKER_SANDBOXES` with Blaxel as primary yet.** A cancelled
swarm run never reaches the cleanup, so its snapshot stays on the workspace. This holds
until cancellation deletes the snapshot.

## Blaxel status

`blaxel` is registered (`PROVIDER_IDS = ["e2b", "blaxel"]`). It counts as configured
only when both `BL_API_KEY` and `BL_WORKSPACE` are set (`PROVIDER_KEYS` in `config.ts`,
which the registry checks too). Defaults are unchanged: `SANDBOX_PROVIDER` is `e2b` and
the fallbacks are empty, so no sandbox is created on Blaxel until it is listed. Setting
the keys alone still puts Blaxel in the cap, project-kill and lookup fan-out. As a
non-primary provider, a failing Blaxel list there is handled as under "Fan-out
resilience": bounded to 5 s and cooled; kill and lookup skip it, the cap skips it only
while it is cooling, and E2B as primary still fails closed. To drop Blaxel entirely,
remove its keys (runbook in docs/DEPLOYMENT.md).
- **Ids.** The native id is the sandbox name, `cn-` plus 20 lowercase alphanumerics.
  It passes `NATIVE_ID` unchanged and always reaches the client prefixed (`blaxel:cn-…`).
- **Ownership.** `metadata` is stored as Blaxel labels. `list` filters them exactly on
  our side, because Blaxel's `q` search is a substring match.
- **Lifetime.** A `date` expiration policy deletes the sandbox at `endAt` even if our
  kill fails. `connect({ timeoutMs })` only extends it.
- **`/proc` fallback.** Blaxel has no `listCommands`, so it is the first adapter on the
  `/proc` view. A dev-server restart from it passes the whole inherited environment.
- **Order.** The intended production order is `blaxel,daytona`, with Daytona last resort
  (warning page and egress allowlist below its Tier 3).
- **Privacy.** The privacy page and SECURITY.md subprocessor text must name Blaxel
  **before** it is listed in production. That wording is a separate, lead-owned change.

## Accounts

Users will be able to connect their own provider account, so one provider can have several
accounts. `account` (the connection's id) on `SandboxProvider`, `Sandbox` and
`ListedSandbox` says which; absent means ours. The owner's preview runs on one when chosen; the
agent's sandboxes and public previews still run on ours. Finding
and using one needs `SANDBOX_USER_ACCOUNTS=true` (default off); cleaning up after one never does.
- **Ids.** A connected account's sandbox is `e2b~<connectionId>:<nativeId>`, and its snapshot
  ids take the same prefix. Ids on our accounts are unchanged. The connection id is a
  pointer, never proof of ownership: whoever opens a connection must check whose it is.
- **Refusal.** `getProvider(id, account)` throws `SandboxConfigError` for any account, so an
  id that names one never reaches ours. Pools match on provider and account (`findProvider`).
- **Cooldown.** Keyed by `accountKey`. `createWithFailover` refuses a provider with an
  `account`. `FanoutHealth.primary` is always our account; for the stop of a project's earlier
  previews before a boot on a connection it is that connection (`AccountHealth`).
- **A user's E2B account.** `openUserE2bProvider` is the only way to open one. It pins every option
  the SDK would fill from our environment, and while one that can't be pinned off is set it neither
  opens nor sends a request. It creates only
  from the template its connection names, never ours. `forAccount` names the connection on
  everything it returns and tags every create with `codenayaConnection`; a sandbox without that
  tag is the user's own and is never listed, opened or killed. Snapshots carry no tags, so only
  ids we stored may be deleted.
- **Typed failures.** `SandboxKeyRejectedError`, `SandboxAccountBlockedError`,
  `SandboxImageNotFoundError` and `SandboxUnreachableError` are thrown only for a user's
  account, without the vendor error as `cause`, which could echo their key.
- **Failures that look like success.** The E2B SDK drops an error response without a body. On a
  user's account its logger tells us the status, and a kill counts only once a second read no
  longer finds the sandbox, also when the kill itself got a 404. A 404 without E2B's own code
  proves nothing. An error inside the sandbox never says that it is gone. Our own account
  still has the empty-body gap.
- **Lookup.** `connected-accounts.ts` is the only place that opens a stored connection. A user's
  request reaches one only when `connection.userId` is that user: the account's owner can write any
  metadata. Someone else's, unknown and malformed ids get the same 404. A connection that can't be
  opened is an error, never a reason to look on our account. The cache drops a handle, and so the
  key in it, 5 minutes after it first got it; a boot under way holds its own until it ends.
- **Lifetime.** `forAccount` stores when a sandbox ends (`codenayaExpiresAt`, an hour after its
  create) and `connect` never extends past it. So 70 minutes after its create nothing of ours
  still runs there, unless the user paused it or extended it with their own key.
- **Runtime fence.** An id that can't be read or opened is a failed kill, not a finished one.
  It leaves the handle `revoke_failed`, which denies the project's secret previews until a
  kill succeeds. On a connected account that ends after those 70 minutes, unless E2B didn't
  answer or throttled us, which means retry, as does a failure of our own database. Failed
  kills take turns, so 25 that can't succeed don't stop the rest.
- **Failed stops.** A connected sandbox that a DELETE could not kill gets a handle of its own,
  without a project, for the sweep to retry.
- **Template.** A user's account can't start our template, so a background job builds it there, only
  when the user asks (`startTemplateBuild`). `template-recipe.ts` is the one recipe, for that and for
  `npm run e2b:template`; a change to it needs a new `TEMPLATE_RECIPE_VERSION`, which a test
  enforces. A connection stores its template's name, id, build id and recipe version, and sandboxes
  start from `<template id>:<build id>`, since the user can move the name to another build.
- **Ready.** A connection runs projects only through `openReadyConnection`, which refuses one without
  a template. It gets that once one sandbox from the build ran `node --version` and was killed. A new
  recipe leaves the old template in use until the user asks for the new one and that is ready.
- **Private.** The job also asks E2B whether the template is public, before the test, and refuses one
  that is. E2B makes templates private, and ours holds no files or secrets of a project, so this costs
  one request a build rather than one a start. A template that the user publishes later is not noticed.
- **Preview boot.** `openChosenAccount` asks Convex where a new preview goes: the project's setting,
  the owner's default, then ours. The request can't say. Every failure is an error with a fixed text and
  a `reason` (code `account`), and nothing starts on ours. The account is opened before the project's
  earlier previews are stopped, on ours and on all the owner's connections; only the chosen account
  must answer. There is one create, without failover or cooldown, and the cap counts that account only.
  A resumed boot, a sync and a stop follow the sandbox's id, not the setting.
- **Changes during a start.** After the create, and before a file or a secret goes in, the connection
  is read again. If it was removed or has another key, the sandbox is stopped through its own handle,
  and by the sweep if that fails. A create that got no answer may still have made a sandbox: the
  project's next boot, the connection's removal or the end of its hour stops it.
- **Lost templates.** A create that E2B answers with a 404 drops the stored template, if it is still
  the same build, so that the user can ask for a build again; that first looks for the old one.
- **One build per attempt.** The random name is saved, and checked to be free, before the template is
  created, and the build id before the build starts, so a repeated step finds what an earlier one
  did. That takes the SDK's two requests one by one (`e2b-templates.ts`). We never delete a template,
  or build into one whose name or id we did not save. Asking again after a failure goes on with the
  earlier build, unless that failed.
- **Late builds.** Every write is refused in Convex unless the attempt is still under way, the key is
  the one the job used and the connection isn't being removed. An attempt ends after 20 minutes. Only
  ids and codes reach Inngest, the logs and the row, never E2B's text.
- **Routes.** `/api/sandbox-connections/**` connects, tests, builds, replaces the key and removes, each
  through `connectionRoute`. A key is saved only after E2B took it in one free read. An answer is one of
  our own texts with a code, and a log has an error's name and code only. A key that E2B rejects, in a
  test or in a build, marks the connection invalid; a blocked account, a limit or no answer doesn't.
  All but removal need `SANDBOX_USER_ACCOUNTS`: turning that off must not leave a user's key with us.
- **Removal.** The 5-minute sweep also stops everything tagged on connections being removed,
  paused sandboxes included, then deletes the row and its key. It waits at least 10 minutes, for
  a start that was under way, and at most 70, whether or not the kills worked. A template build
  under way, which E2B can't stop, holds the row until it ends or its attempt's 20 minutes are up.
  A sweep takes 10 rows, longest waiting first, and a user can have 10 in all, live or being
  removed, so one user's removals don't hold up another's.
- **Replacing a key.** `replaceConnectionKey` first stops everything with the old key, or refuses:
  the new key may open another account, where "not found" proves nothing. For the same reason a
  runtime registered up to 10 minutes after the change is not killed by a "not found". The connection
  is not ready again until the user asks for a build, which reuses the template if the account is the same.
