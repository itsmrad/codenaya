import { createHash, randomBytes } from "node:crypto";

import { runOrThrow } from "@/features/sandbox-preview/server/provider/helpers";
import type { Sandbox } from "@/features/sandbox-preview/server/provider/types";

import type { MachineCommand } from "../machine";
import packageJson from "../recipe/package.json";
import packageLock from "../recipe/package-lock.json";
import { RUNNER_SCRIPT, RUNS_DIR, RUN_SCRIPT, type ServerCheck, TOOLS_SCRIPT } from "./runner-script";
import { MACHINE_DIR, SETUP_SCRIPT, TERMINAL_PORT } from "./setup-script";
import { TERMINAL_SCRIPT } from "./terminal-script";

/**
 * What our server does inside an agent machine (ADR 0026), always as root through the provider.
 * Nothing here returns what a command printed: `claude auth status` names the user's account.
 */

const TICKETS = "/run/agent-machine/tickets";
/** For the browser to connect once it has its ticket. */
export const TICKET_MS = 60_000;

const FILES = [
  { path: `${MACHINE_DIR}/recipe/package.json`, data: JSON.stringify(packageJson, null, 2) },
  { path: `${MACHINE_DIR}/recipe/package-lock.json`, data: JSON.stringify(packageLock, null, 2) },
  { path: `${MACHINE_DIR}/recipe/terminal.mjs`, data: TERMINAL_SCRIPT },
  { path: `${MACHINE_DIR}/recipe/run.sh`, data: RUN_SCRIPT },
  { path: `${MACHINE_DIR}/recipe/runner.mjs`, data: RUNNER_SCRIPT },
  { path: `${MACHINE_DIR}/recipe/tools.mjs`, data: TOOLS_SCRIPT },
  { path: `${MACHINE_DIR}/setup.sh`, data: SETUP_SCRIPT },
];
/** Any change to the recipe is a new version, and an older machine is brought up to it. */
const VERSION = createHash("sha256").update(JSON.stringify(FILES)).digest("hex");

const ENV =
  "env -i HOME=/home/agent TMPDIR=/home/agent/tmp TERM=xterm-256color LANG=C.UTF-8 DISABLE_AUTOUPDATER=1 " +
  "PATH=/usr/local/bin:/usr/bin:/bin";
const CLAUDE = `${MACHINE_DIR}/claude`;
const asAgent = (command: string) => `cd / && runuser -u agent -- ${ENV} timeout -k 5 20 ${command} </dev/null >/dev/null 2>&1`;

const root = (timeoutMs: number) => ({ user: "root" as const, timeoutMs });

/** Installs and closes the machine unless it is this version already. Throws unless its own checks pass. */
export const setUpMachine = async (sandbox: Sandbox, { needsEnvd = true } = {}) => {
  const isCurrent = await sandbox.run(`[ "$(cat ${MACHINE_DIR}/version)" = "${VERSION}" ]`, root(10_000));
  if (isCurrent.exitCode === 0) return "";
  await runOrThrow(sandbox, `mkdir -p ${MACHINE_DIR}/recipe`, root(10_000));
  await sandbox.writeFiles(FILES, { user: "root" });
  const { stdout } = await runOrThrow(sandbox, `VERSION=${VERSION} NEEDS_ENVD=${needsEnvd ? 1 : 0} bash ${MACHINE_DIR}/setup.sh`, root(90_000));
  return stdout;
};

/** Bash's own TCP client; the port is only ever `agent`'s (`TERMINAL_PORT`). */
const IS_LISTENING = `(exec 3<>/dev/tcp/127.0.0.1/${TERMINAL_PORT}) 2>/dev/null`;

const START_TERMINAL =
  `cd /home/agent && exec setpriv --reuid agent --regid agent --clear-groups --inh-caps=+net_bind_service --ambient-caps=+net_bind_service ` +
  `${ENV} TERMINAL_PORT=${TERMINAL_PORT} TERMINAL_TICKETS=${TICKETS} TERMINAL_CLAUDE=${CLAUDE} node ${MACHINE_DIR}/recipe/terminal.mjs`;

/** Starts the terminal server unless it runs, and gives the machine a ticket for one connection from `origin`. */
export const openTerminal = async (sandbox: Sandbox, { origin, command }: { origin: string; command: MachineCommand }) => {
  // Before the server: it needs the folder, which only `agent` may read, so not `user`.
  const ticket = randomBytes(32).toString("base64url");
  const file = `${TICKETS}/${createHash("sha256").update(ticket).digest("hex")}`;
  await runOrThrow(
    sandbox,
    `umask 077 && install -d -o agent -g agent -m 700 ${TICKETS} && rm -f ${TICKETS}/* && printf %s "$CONTENT" > ${file} && chown agent:agent ${file}`,
    { ...root(10_000), envs: { CONTENT: JSON.stringify({ origin, command, validMs: TICKET_MS }) } },
  );
  if ((await sandbox.run(`bash -c '${IS_LISTENING}'`, root(10_000))).exitCode !== 0) {
    await sandbox.start(START_TERMINAL, { user: "root" });
    await runOrThrow(sandbox, `bash -c 'for i in $(seq 100); do ${IS_LISTENING} && exit 0; sleep 0.1; done; exit 1'`, root(15_000));
  }
  return { ticket, url: (await sandbox.previewUrl(TERMINAL_PORT)).replace(/^http/, "ws") };
};

/**
 * Runs one prompt with Claude Code and gives back its events, one JSON object a line. Nothing calls it yet:
 * the next step sends the events to the chat instead of waiting for the end.
 */
export const runClaude = async (sandbox: Sandbox, input: { prompt: string; model?: string } | { check: ServerCheck }, { timeoutMs = 120_000 } = {}) => {
  const file = `${RUNS_DIR}/${randomBytes(12).toString("hex")}`;
  await runOrThrow(sandbox, `install -d -m 700 ${RUNS_DIR}`, root(10_000));
  await sandbox.writeFiles([{ path: file, data: JSON.stringify(input) }], { user: "root" });
  return (await sandbox.run(`bash ${MACHINE_DIR}/recipe/run.sh ${file}`, root(timeoutMs))).stdout;
};

/**
 * How many servers of others Claude Code connects to on this machine, `connectors` of them from the user's Claude
 * account. No prompt is sent, so no model is asked and nothing in them is read.
 */
export const countServers = async (sandbox: Sandbox, check: ServerCheck) => {
  const events = (await runClaude(sandbox, { check })).split("\n").filter(Boolean).map((line) => JSON.parse(line) as { type: string });
  const found = events.find((event): event is { type: "servers"; connectors: number; all: number } => event.type === "servers");
  if (!found) throw new Error("Claude Code gave no list of servers");
  return { connectors: Number(found.connectors), all: Number(found.all) };
};

/** Null when Claude Code gave no clear answer. */
export const readSignIn = async (sandbox: Sandbox) => {
  const { exitCode } = await sandbox.run(asAgent(`${CLAUDE} auth status`), root(30_000));
  return exitCode === 0 ? true : exitCode === 1 ? false : null;
};

/** Ends all that runs as `agent`: the terminal, its server and Claude Code. */
export const stopAgent = async (sandbox: Sandbox) => {
  await sandbox.run(`rm -rf ${TICKETS}; pkill -KILL -u agent`, root(10_000));
};

/**
 * Logs out, then deletes everything `agent` has, whatever the logout said: a login that Anthropic
 * didn't hear about must not stay on the disk either. Throws unless its home is empty after.
 */
export const signOutMachine = async (sandbox: Sandbox) => {
  await stopAgent(sandbox);
  await sandbox.run(asAgent(`${CLAUDE} auth logout`), root(30_000));
  await stopAgent(sandbox);
  await runOrThrow(
    sandbox,
    "find /tmp /var/tmp /dev/shm -xdev -user agent -delete; rm -rf /home/agent && install -d -o agent -g agent -m 700 /home/agent /home/agent/tmp",
    root(30_000),
  );
};
