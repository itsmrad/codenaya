import { MACHINE_DIR } from "./setup-script";

/**
 * One run of Claude Code in an agent machine (ADR 0026, part 2). Three programs, joined by pipes:
 *
 * - `run.sh` (root) starts the other two, and ends all that project code left running.
 * - `runner.mjs` (`agent`) calls the Agent SDK's `query()`. Claude Code can read the sign-in, so every
 *   built-in tool of its is off: a file told it what to do, or a link, could lead one there.
 * - `tools.mjs` (`user`) does what Claude asks for, as the same Linux user as the project's own code.
 *
 * Strings, so our bundler can't change what is sent.
 */

export const PROJECT_DIR = "/home/user/project";
/** A run's input, in a folder of root's: a command line can be read by every user. */
export const RUNS_DIR = "/run/agent-machine/runs";

/** Under the 50,000 characters from which Claude Code keeps a tool's result in a file instead of showing it. */
const MAX_RESULT = 40_000;
const MAX_FILE = 1_000_000;

/** What a run without a prompt is for: only counts the servers Claude Code connects to, with the account's connectors let in or kept out. */
export type ServerCheck = "connectors let in" | "connectors kept out";
/** The connectors come about a second after the start. */
const CHECK_MS = 10_000;

/** $1: the input file. Its standard output is the runner's. */
export const RUN_SCRIPT = String.raw`#!/bin/bash
set -euo pipefail
input=$1
trap 'rm -f "$input"; pkill -KILL -u user || true' EXIT
path=/usr/local/bin:/usr/bin:/bin
as="--clear-groups --no-new-privs env -i LANG=C.UTF-8 PATH=$path"
cd /

# Root does nothing in either user's folders: a link that project code left there would lead it elsewhere.
# So each makes and enters its own, as itself.
coproc TOOLS {
  exec setpriv --reuid user --regid user $as HOME=/home/user \
    bash -c 'mkdir -p ${PROJECT_DIR} && cd ${PROJECT_DIR} && exec node ${MACHINE_DIR}/recipe/tools.mjs' 2>/dev/null
}
# Opened again, because bash closes a coprocess's own ends in every program it starts.
exec 3<"/dev/fd/${"$"}{TOOLS[0]}" 4>"/dev/fd/${"$"}{TOOLS[1]}"

# Not in the project: Claude Code itself reads files of the folder it is started in.
setpriv --reuid agent --regid agent $as HOME=/home/agent TMPDIR=/home/agent/tmp \
  bash -c 'umask 077 && mkdir -p ~/work ~/tmp && cd ~/work && exec node ${MACHINE_DIR}/recipe/runner.mjs' <"$input"
`;

export const RUNNER_SCRIPT = String.raw`
import { Socket } from "node:net";
import { text } from "node:stream/consumers";
import { createSdkMcpServer, query, tool } from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod";

const input = JSON.parse(await text(process.stdin));
const emit = (event) => process.stdout.write(JSON.stringify(event) + "\n");

/**
 * Asks the helper. Project code runs as the same user and could answer in its place, so an answer is
 * only ever text for the model, and one that never ends is cut off here.
 */
const MAX_LINE = ${MAX_RESULT * 8};
const waiting = new Map();
let nextId = 0;
let isHelperGone = false;
const loseHelper = () => {
  isHelperGone = true;
  for (const resolve of waiting.values()) resolve({ ok: false, text: "The project's shell stopped" });
  waiting.clear();
};
// Sockets and not file streams, whose waiting read would keep this process from ending.
const answers = new Socket({ fd: 3, writable: false }).setEncoding("utf8");
const questions = new Socket({ fd: 4, readable: false });
let rest = "";
answers.on("data", (chunk) => {
  const lines = (rest + chunk).split("\n");
  rest = lines.pop();
  if (rest.length > MAX_LINE) return answers.destroy();
  for (const line of lines) {
    let answer;
    try { answer = JSON.parse(line); } catch { continue; }
    const resolve = waiting.get(answer?.id);
    waiting.delete(answer?.id);
    resolve?.({ ok: answer.ok === true, text: String(answer.text).slice(0, ${MAX_RESULT}) });
  }
});
answers.on("error", loseHelper);
answers.on("close", loseHelper);
questions.on("error", loseHelper);

const ask = (name) => async (args) => {
  const { ok, text } = await new Promise((resolve) => {
    if (isHelperGone) return resolve({ ok: false, text: "The project's shell stopped" });
    const id = ++nextId;
    waiting.set(id, resolve);
    questions.write(JSON.stringify({ id, name, args }) + "\n");
  });
  return { content: [{ type: "text", text: text || "(no output)" }], isError: !ok };
};

const path = z.string().describe("Relative to the project's folder, like src/App.tsx");
const tools = [
  tool("bash", "Runs a shell command in the project's folder. Use it to list and search files too.", {
    command: z.string(),
    timeoutSeconds: z.number().int().min(1).max(600).optional().describe("120 when left out"),
  }, ask("bash")),
  tool("read", "Reads a text file of the project, with line numbers.", {
    path, offset: z.number().int().min(1).optional().describe("First line to read"), limit: z.number().int().min(1).optional(),
  }, ask("read")),
  tool("write", "Writes a whole file, and makes its folders.", { path, content: z.string() }, ask("write")),
  tool("edit", "Replaces text that occurs exactly once in a file, or every occurrence with replaceAll.", {
    path, oldText: z.string().min(1), newText: z.string(), replaceAll: z.boolean().optional(),
  }, ask("edit")),
];

/** A run of a prompt always keeps them out: the check that lets them in never sends one. */
const letIn = input.check === "connectors let in";
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
/** Servers that aren't ours, whatever name they have. */
const strangers = (servers) => servers.filter(({ name, source }) => name !== "project" || source !== "sdk");

let hasEnded = false;
const end = (event) => {
  if (!hasEnded) emit({ type: "end", ...event });
  hasEnded = true;
};
let run;
/** Ends the run when there is a server that isn't ours. One can come late, so once isn't enough. */
const assertOnlyOurs = async (servers) => {
  if (strangers(servers ?? await run.mcpServerStatus()).length === 0) return true;
  end({ reason: "unexpected_server", isError: true });
  run.close();
  return false;
};
async function* prompt() {
  if (!input.check && await assertOnlyOurs()) {
    yield { type: "user", message: { role: "user", content: input.prompt }, parent_tool_use_id: null };
  }
  // With no prompt nothing is sent, and the run stays open until it is closed.
  if (input.check) await new Promise(() => {});
}

try {
  run = query({
    prompt: prompt(),
    options: {
      pathToClaudeCodeExecutable: "${MACHINE_DIR}/claude",
      cwd: process.cwd(),
      model: input.model,
      // Nothing that Claude Code does by itself, as "agent", may be led by the model or by a file.
      tools: [],
      mcpServers: { project: createSdkMcpServer({ name: "project", tools }) },
      strictMcpConfig: !letIn,
      allowedTools: ["mcp__project"],
      permissionMode: "dontAsk",
      // Without it "@/some/file" in a prompt puts that file into it, and "/name" runs a command.
      verbatimPrompts: true,
      // The user's own, because some ways to sign in are kept there.
      settingSources: ["user"],
      settings: { disableAllHooks: true, disableClaudeAiConnectors: !letIn },
      settingsDelivery: "initialize",
      // Without one Claude Code asks a model for it, on the user's plan.
      title: "Codenaya",
      env: {
        HOME: process.env.HOME, TMPDIR: process.env.TMPDIR, CLAUDE_CODE_TMPDIR: process.env.TMPDIR,
        PATH: process.env.PATH, LANG: process.env.LANG, DISABLE_AUTOUPDATER: "1",
        // The mail and documents that the user connected to their Claude account are no business of a project.
        // This, strictMcpConfig and disableClaudeAiConnectors each keep them out alone.
        ...(letIn ? {} : { ENABLE_CLAUDEAI_MCP_SERVERS: "false" }), ENABLE_TOOL_SEARCH: "false",
        CLAUDE_CODE_DISABLE_CLAUDE_MDS: "1", CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1",
      },
      systemPrompt: { type: "preset", preset: "claude_code", append: "The project is in ${PROJECT_DIR}. Work on it only with the project tools." },
    },
  });
  if (input.check) {
    let found = [];
    for (const until = Date.now() + ${CHECK_MS}; Date.now() < until; await sleep(250)) {
      found = strangers(await run.mcpServerStatus());
      if (found.some(({ source }) => !letIn || source === "claudeai")) break;
    }
    // Numbers only: a name says what the user has connected.
    emit({ type: "servers", connectors: found.filter(({ source }) => source === "claudeai").length, all: found.length });
    end({ reason: "checked", isError: false });
    process.exit(0);
  }
  for await (const message of run) {
    if (message.type === "system" && message.subtype === "init" && !(await assertOnlyOurs(message.mcp_servers))) break;
    if (message.type === "assistant" && !(await assertOnlyOurs())) break;
    if (message.type === "assistant" && message.error) {
      // One of the SDK's fixed words, like "rate_limit". The text beside it can name the account.
      emit({ type: "error", reason: message.error });
    } else if (message.type === "assistant") {
      for (const block of message.message.content) {
        if (block.type === "text") emit({ type: "text", text: block.text });
        if (block.type === "tool_use") emit({ type: "tool", name: block.name.replace("mcp__project__", ""), input: block.input });
      }
    }
    if (message.type === "result") {
      end({ reason: message.subtype, isError: message.is_error, sessionId: message.session_id });
    }
  }
} catch {
  // After a result with an error query() throws too. Not its message, for the same reason as above.
  end({ reason: "failed", isError: true });
}
process.exit(0);
`;

export const TOOLS_SCRIPT = String.raw`
import { spawn } from "node:child_process";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";

const MAX = ${MAX_RESULT};
/** Its start and its end: a failing build says what is wrong last. */
const shorten = (text) => text.length <= MAX ? text : text.slice(0, MAX / 4) + "\n[... cut ...]\n" + text.slice(-(MAX * 3) / 4 + 20);

const readText = async (path) => {
  const file = await stat(path);
  if (!file.isFile()) throw new Error("Not a file");
  if (file.size > ${MAX_FILE}) throw new Error("The file is too large");
  return readFile(path, "utf8");
};

const run = {
  bash: ({ command, timeoutSeconds = 120 }) => new Promise((done) => {
    // Its own group, so that a time limit ends all it started. What it leaves in the background goes on until the run ends.
    const child = spawn("bash", ["-c", command], { detached: true, stdio: ["ignore", "pipe", "pipe"] });
    let output = "";
    const add = (data) => { output = shorten(output + data); };
    child.stdout.setEncoding("utf8").on("data", add);
    child.stderr.setEncoding("utf8").on("data", add);
    let isLate = false;
    const timer = setTimeout(() => { isLate = true; try { process.kill(-child.pid, "SIGKILL"); } catch {} }, timeoutSeconds * 1000);
    child.on("error", (error) => { clearTimeout(timer); done({ ok: false, text: error.message }); });
    // Not "close", which waits for a server left in the background.
    child.on("exit", (code) => setTimeout(() => {
      clearTimeout(timer);
      const note = isLate ? "\n[ended after " + timeoutSeconds + " s]" : code === 0 ? "" : "\n[exit code " + code + "]";
      done({ ok: code === 0, text: output + note });
    }, 50));
  }),
  read: async ({ path, offset = 1, limit = 2000 }) => {
    const lines = (await readText(resolve(path))).split("\n").slice(offset - 1, offset - 1 + limit);
    return { ok: true, text: shorten(lines.map((line, i) => offset + i + "\t" + line).join("\n")) };
  },
  write: async ({ path, content }) => {
    await mkdir(dirname(resolve(path)), { recursive: true });
    await writeFile(resolve(path), content);
    return { ok: true, text: "Written" };
  },
  edit: async ({ path, oldText, newText, replaceAll = false }) => {
    const parts = (await readText(resolve(path))).split(oldText);
    if (parts.length === 1) throw new Error("oldText is not in the file");
    if (parts.length > 2 && !replaceAll) throw new Error("oldText is in the file " + (parts.length - 1) + " times");
    await writeFile(resolve(path), parts.join(newText));
    return { ok: true, text: "Edited" };
  },
};

const answer = async (line) => {
  const { id, name, args } = JSON.parse(line);
  const result = await run[name](args).catch((error) => ({ ok: false, text: error.message }));
  process.stdout.write(JSON.stringify({ id, ...result }) + "\n");
};
// Not readline, which also ends a line at U+2028.
let rest = "";
process.stdin.setEncoding("utf8").on("data", (chunk) => {
  const lines = (rest + chunk).split("\n");
  rest = lines.pop();
  lines.forEach(answer);
}).on("end", () => process.exit(0));
`;
