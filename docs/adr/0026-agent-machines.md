# 0026. Agent machines: running Claude Code with the user's own sign-in

- Status: Accepted
- Date: 2026-12-27
- Related: ADR 0001 (ownership), 0002 (agent runtime), 0011 (credits), 0015 (sandbox seam), 0019 (model relay), 0020 (queue)

## Context

Some users already pay for a Claude plan and want to build in Codenaya with it. They should
pick a model under "Claude Code" in the chat, and the run should use Codenaya's files, tools,
preview, checkpoints and Stop. It is a second harness beside our agent, not a replacement.

Anthropic's rules decide the shape (read on 2026-12-27:
[legal and compliance](https://code.claude.com/docs/en/legal-and-compliance),
[Agent SDK overview](https://code.claude.com/docs/en/agent-sdk/overview)):

- A platform may host Claude Code in sandboxes when the binary is unmodified, no built-in
  sign-in method is removed or limited, each user signs in as themselves and pays Anthropic
  directly, and the platform accepts Anthropic's Commercial Terms.
- Developers may not collect, store or pass on Claude credentials or session tokens.
- Products built on the Agent SDK may not offer claude.ai login without Anthropic's prior approval.
- We may say in plain text that a machine runs Claude Code. The name may not be part of ours.

The first and third rule pull in different directions for a product that does both. Only
Anthropic can settle that, so the whole feature is behind a switch.

## Decision

### The switch

`AGENT_MACHINES=true` turns it on. It is off by default and read on the server for every
request, and the server refuses to create or open a machine while it is off. It stays
off on the hosted site until Anthropic's approval is confirmed. Closing, sign-out and delete always
work, and with the switch off the sweep deletes every machine, so no login outlives it.

### The machine

One machine for one user and one project, in `agentMachines` (Convex). It is a sandbox behind
the seam of ADR 0015, never the preview, which others may open through a link.

- **Where.** On Codenaya's sandbox account by default. When the project or its owner chose a
  connected account (`openChosenAccount`), there. The user's own computer is part 4. A failure on
  a chosen account is an error, never a quiet start on ours.
- **Vendor.** It needs a provider that can pause, which today is E2B. Without one, creating a
  machine is refused.
- **Its own tags.** Previews are found, counted, reused by the build check and killed by their
  `userId` and `projectId` tags. A machine has neither. It carries `agentMachine`, `machineOwner`
  and `machineProject`, so no preview path can stop it, write files to it or build in it, and
  `getOwnedSandbox` answers "not found" for its id.
- **Recipe.** There is no image of its own. `setup.sh` runs as root on the ordinary preview image at the first
  start and does nothing when its version is already there. It installs the published Agent SDK and
  the Claude Code that comes with it from a lockfile (exact versions and hashes, no install
  scripts), and closes the machine as described below. The whole setup takes 15 to 23 s on E2B. The same script
  updates an old machine and works on a connected account, without a second template to build.

### Signing in

1. The browser asks our server to open the machine. The server checks the session, the origin and
   that the project is the user's, wakes or creates the machine, and writes the SHA-256 of a
   random ticket into it, with an expiry (60 s) and our site's origin.
2. The browser connects to the machine itself, over `wss`, and sends the ticket as its first
   message, not in the address, where a log could keep it. The machine accepts a ticket once.
3. The machine runs `claude auth login` in a terminal. The user opens Anthropic's page from there and
   types the code into that terminal. A second button starts `claude` itself, whose own login screen
   has every other method, since we may not limit them.
4. The server runs `claude auth status` in the machine with its output thrown away, because that names the
   account. The exit code gives "signed in: yes or no", which is stored with a time. Nothing else is.

There is no signing key and no new secret: whoever can write a ticket into the machine is our
server. A ticket fits only the machine it was written to, and is gone after its use.

The terminal server runs as `agent`, never as `user` or root, from a folder that only root can write to. The
tickets are in a folder that only `agent` and root can read or write. It listens on port 700: ports below 1024 are
closed to `user`, so project code can't take the terminal's place and ask for the code itself.

On a phone, opening Anthropic's page can cut the connection. So the program goes on for up to 10 minutes without a
browser, and one with a new ticket gets the same terminal back.

### Keeping and ending the login

The login is in `/home/agent` on the machine's disk. A pause keeps it and a delete ends it.
Nothing copies it: a machine is never snapshotted, forked or used as a template, and a duplicated or
remixed project starts without one. Swarm workers get none.

Sign-out stops everything that `agent` runs, runs `claude auth logout`, then deletes that user's
whole home, whatever the logout answered.

### Limits, pause and delete

Codenaya pays for machines on its account until part 3.

- **The preview cap.** A machine doesn't use one of the 3 live previews, since a run needs both a
  machine and a preview. It has a limit of its own: 3 machines per user, awake or paused, counted in
  Convex when one is created, on any account. A 4th is refused, and the user deletes one. We never
  delete a login to make room.
- **Pause.** A machine pauses when its terminal closes, and 10 minutes after it was last opened in
  any case. The provider does the second one itself (`onTimeout: pause`), so a crash of ours can't
  leave one running. Requests from the internet don't wake it.
- **Delete.** After 14 days without use, when the project or the account is deleted, or when the
  user asks. The row goes only when the kill worked, and never while its sandbox may still be on the way, so a failed one is tried again by the 5-minute sweep.
- **Cost.** 2 vCPU and 2 GiB cost $0.000037 a second at E2B's list price: about $0.02 for a
  10-minute sign-in, and at most $0.40 an hour for a user who keeps 3 awake. E2B says that paused
  sandboxes cost no compute and don't count as concurrent. Awake ones share our account's
  concurrency limit with the previews.

## Threat model

What we protect is the login. Who could want it:

| Who | What holds | How it is checked |
| --- | --- | --- |
| Another Codenaya user, or a link visitor | Every request checks the owner; the sandbox id is never enough | Convex and route tests |
| Someone who finds the machine's address | The port answers nothing without a fresh, unused ticket from our origin | Terminal tests |
| Our own server, logs and database | The terminal's traffic doesn't pass them, and command output is dropped | Tests look for a planted login in both |
| The project's code | A separate Linux user, see below | Container test |
| Anyone who reaches E2B's control port, project code included | It asks for a token that `user` can't get, see below | SDK test, and the setup's own check in every machine |
| Claude itself, told by a file or a prompt to read the login | It has no tool that runs as `agent`, see "A run" | Container test with the real Claude Code |

### Project code

Anthropic says of Claude Code's own shell sandbox that it "isn't a security boundary", so it can only be an
extra. The boundary is the kernel's: Claude Code runs as `agent`, whose home is `0700`, and project
code runs as `user`.

On its own that would hold nothing. E2B's sandboxes come with passwordless `sudo` for `user`, an
empty root password, an SSH server that accepts it, and a world-writable `/usr/local`, where Node
is. So `setup.sh` removes the setuid and setgid bits and the file capabilities from every file, locks both passwords, stops
SSH, makes `/usr/local` root's, and closes root's files that are open to all (`/etc/inittab` is). Then it tries, as `user`, to become root and to read `agent`'s home. If
either works, it fails, and no terminal starts.

### E2B's control port

A daemon of E2B's, `envd`, runs as root in every sandbox and starts processes as any user on port 49983, which is
reachable from inside and outside. It is safe only because it asks for a token. We create the
machine with `secure: true`, said explicitly and held by a test, because without it no token is set.

`user` can't get that token. This is from E2B's source,
[e2b-dev/infra at `e776f13`](https://github.com/e2b-dev/infra/tree/e776f13d5434a056a670bea7e4d7ef207431cc7c):

- It is an HMAC of the sandbox's id with a seed that stays on E2B's servers (`packages/api/internal/sandbox/sandbox_envd_secret.go`).
- In the machine only `envd` holds it, in the memory of a root process (`packages/envd/internal/api/auth.go`). It is not in the
  environment or in `/run/e2b`, which name only the sandbox and its template.
- The metadata address `169.254.169.254` answers any process, but only with the token's SHA-512
  (`packages/orchestrator/pkg/sandbox/fc/mmds.go`). `/init` can be called without the token and refuses to change it to one
  that doesn't match that hash (`packages/envd/internal/api/init.go`).

What E2B runs may differ from that source. So `setup.sh` asks the real daemon, as `user` and without a token, to start a
process as root and to read a file of root's. Unless both are refused with a 401, or if no daemon answers, the setup
fails and no terminal starts. In a plain container it reports "not run", never "passed".

### A run

Claude Code can read the login, and its built-in tools run in its own process. So a file that tells Claude what to do,
or a link in the project, could lead one of them there. Three programs joined by pipes keep them apart:

- `runner.mjs` runs as `agent` and calls the Agent SDK's `query()`. All built-in tools are off (`tools: []`). Claude gets
  `bash`, `read`, `write` and `edit` of ours, over MCP inside the runner.
- `tools.mjs` runs as `user` and does what those four ask for. The kernel refuses it the login, by any path, link or command,
  so it checks none itself. Project code is the same user and could answer for it, so the runner takes an answer only as
  text for the model, of limited length.
- `run.sh` starts both as root, passes the prompt in a file that `user` can't read, and at the end kills all that `user` still runs.
  Root itself does nothing in a folder that `user` or `agent` can write to: a link left there by an earlier run would lead it
  elsewhere. Each user makes and enters its own folder, after root has changed to that user.

None of the three listens on a port. What the runner passes on is Claude's text, its tool calls, and for an error only the SDK's
fixed word for it (`rate_limit`, `authentication_failed`), because the text of an error can name the account.

Claude Code also reads things without a tool. With the first protection off, the planted login did go to the model, with hooks on, a
planted one ran, and with the third off, Claude Code connected to a stand-in's connectors:

- `@/some/file` in a prompt puts that file into it, the login's too. `verbatimPrompts` sends the prompt as it is.
- Hooks run commands as `agent`, so they are off. The project's settings, hooks, `CLAUDE.md` and MCP servers are never read,
  since Claude Code is started in a folder of its own. The user's own settings are, because some ways to sign in are kept there.
- A login brings along the mail, documents and other connectors of the user's Claude account. A project has no business with
  them. `strictMcpConfig`, the setting `disableClaudeAiConnectors` and `ENABLE_CLAUDEAI_MCP_SERVERS=false` each leave them out alone,
  and `dontAsk` refuses any tool but ours.
- Should a later Claude Code no longer know those switches, the run ends (`unexpected_server`). The runner asks the SDK which servers
  there are before it sends the prompt, and again at every message of Claude's, because connectors come about a second after the start.

`npm run check:claude-connectors` counts them on a signed-in machine, let in and then kept out, for a developer on a local server. It uses
the same runner, sends no prompt, so that no model is ever near a connected mailbox, and reports numbers without names.

The container test runs the real Claude Code with a planted login and a stand-in under the names of Anthropic's servers that makes the model try
every way in, and looks for the login in all that would have been sent.

### Other places

Installs and previews also stay in the preview's sandbox, in all parts. What part 2 must run in the machine runs as `user`.

### What remains exposed

- **The sandbox provider and whoever holds its key.** On our account that is Codenaya's operators: with
  the E2B key they could open a machine as root and read a login, or its paused disk and memory. The code
  has no path that does, but this is a promise and not a technical barrier. On a connected account the
  same holds for the user's own key, and for us while it is connected. E2B also ends the TLS
  connection, so it could see what is typed into the terminal. The settings page says so in short.
- **Kernel bugs.** `agent` and `user` share one kernel. The machine is a VM of one user, so such a bug opens
  that user's own login only.
- **The user's Codenaya session.** Whoever takes it over, or runs script on our site, can open the
  machine's terminal and use the login.
- **The login's local callback.** While `claude auth login` waits it also listens on localhost, which E2B
  makes reachable from outside. Claude Code protects that itself (OAuth `state` and PKCE).
- **A logout that Anthropic doesn't hear.** The files are gone, but the session may stay valid until it
  expires. The user can end it in their Claude account.

## Stages

**Part 1 (this PR).** The switch, the machine, the recipe, the terminal, sign-out, delete, the state and a
settings section.

**Part 2: chat runs.** Four PRs. Before a chat may use the runner, `npm run check:claude-connectors` has to pass with a
real sign-in.

1. *Runner and isolation* (built, nothing calls it yet). See "A run" above.
2. *Events and files.* The machine sends events to a Convex HTTP action with a token for one run, which can write only that
   run's reply and files. They go through the same live steps, write checks and checkpoints as our agent's.
   This doesn't carry the login.
3. *Life of a run.* A run may outlast a web function (300 s): the machine works on alone, a run's lease extends its time while events
   arrive, and the lost-run sweep ends it when they stop. Stop interrupts the query, then kills `agent`'s
   processes. The session id is kept on the conversation; its transcript stays on the machine.
4. *Picker.* Models under "Claude Code", shown only when signed in, on top of the provider registry as it is then.

**Part 3: charging.** Machine time: the seconds a machine is awake on Codenaya's sandbox account, from times that our
server records, at the provider's cost × 1.25, into the ledger of ADR 0011. That is the default, and an admin can
change it. On a user's connected account or own computer machine time is free, since it costs us nothing. A separate
rate for orchestration exists and is 0. Neither depends on tokens or the model, and AI credits keep the markup they have.

**Part 4: the user's own computer.** The same runner, started by the user, connects out to Convex with a
pairing token. Claude Code uses the sign-in that is already there. The runner never reads it, and we store
only that the computer is connected.

## Alternatives considered

- **Keep the login in Convex, or take a `claude setup-token` token.** Forbidden, and we would hold it.
- **Pass the terminal through our server or the provider's API.** Simpler, but the sign-in code would pass through us.
- **Signed tickets.** They need a key in our environment or a secret per machine. A hash written into the machine needs neither.
- **One machine per user for all projects.** One sign-in instead of several, but the code of one project would share a machine with
  the login used for all. The user's order is one per project.
- **An image of its own.** It saves those seconds at the first start, but needs a build on our account and one on every connected account.
- **Rely on Claude Code's sandbox settings alone.** See the threat model.

## Consequences

- A user signs in once per project, and again after 14 days without use.
- The seam gains three small things: a sandbox that pauses at its timeout, running as root, and listing paused sandboxes by tag. A machine also asks for `secure: true` and public ports.
- On a connected account a machine lives past the hour that ADR 0015 promises for everything we start there. Removing the
  connection, or changing its key, stops it like everything else. If E2B doesn't answer for 70 minutes the
  connection is dropped anyway, and a paused machine is then the user's to delete.
- A provider that can't pause can't host machines.

## Open questions

For the user: Anthropic's approval for claude.ai login in a product on the Agent SDK, and Codenaya's
acceptance of the Commercial Terms.

Checked on real E2B sandboxes on 2026-12-27: the setup and the check of `envd` pass on E2B's own image, a browser reaches
the terminal through E2B's proxy, a file where the sign-in would be survives a pause, and a paused machine isn't woken by a
request. The runner passes the same attempts there, with a planted login and the stand-in for the API. E2B's docs say that only running sandboxes are billed and paused ones are kept until they are deleted. Still
open: a real sign-in, the check of the connectors with one, and what the account's own usage page shows for a paused machine.
