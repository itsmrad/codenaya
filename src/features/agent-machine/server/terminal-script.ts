import { CLOSE_ENDED, CLOSE_REFUSED, CLOSE_REPLACED } from "../machine";

/**
 * The terminal server in an agent machine (ADR 0026), run as `agent`. The browser connects to it
 * directly, so what the user signs in with passes no server of ours. It writes no log.
 *
 * The first message is `{ ticket, cols, rows }`; after that every message is what the user typed,
 * and every answer what the terminal shows. A string, so our bundler can't change what is sent.
 */

/** How long a program goes on without its browser: on a phone, opening Anthropic's page can cut the connection. */
const SESSION_MS = 10 * 60_000;

export const TERMINAL_SCRIPT = String.raw`
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { readFile, rename, stat, unlink } from "node:fs/promises";
import { join } from "node:path";
import { WebSocketServer } from "ws";

const { TERMINAL_PORT, TERMINAL_TICKETS, TERMINAL_CLAUDE } = process.env;
const COMMANDS = { login: " auth login", other: "" };
const MAX_BACKLOG = 64 * 1024;
const MAX_CLIENTS = 20;

/** What the program runs with: nothing of ours but where to keep its files. */
const env = {
  HOME: process.env.HOME, PATH: process.env.PATH, TMPDIR: process.env.TMPDIR,
  TERM: "xterm-256color", LANG: "C.UTF-8", SHELL: "/bin/bash", DISABLE_AUTOUPDATER: "1",
};

/** The one program that runs, with its latest output for a browser that comes back. */
let session = null;

const end = (ended, code) => {
  if (session === ended) session = null;
  clearTimeout(ended.timer);
  ended.child.kill("SIGKILL");
  ended.socket?.close(code);
};

const start = (command, cols, rows) => {
  // "script" gives the program a terminal, and passes it on without writing it anywhere.
  const line = "stty cols " + cols + " rows " + rows + "; exec '" + TERMINAL_CLAUDE + "'" + COMMANDS[command];
  const child = spawn("script", ["-qfec", line, "/dev/null"], { env, cwd: process.env.HOME, stdio: ["pipe", "pipe", "ignore"] });
  const started = { child, command, backlog: Buffer.alloc(0), socket: null, startedAt: Date.now() };
  // By the clock too, below: a paused machine's timers stand still.
  started.timer = setTimeout(() => end(started, ${CLOSE_ENDED}), ${SESSION_MS});
  child.stdin.on("error", () => {});
  child.stdout.on("data", (data) => {
    started.backlog = Buffer.concat([started.backlog, data]).subarray(-MAX_BACKLOG);
    started.socket?.send(data);
  });
  child.on("error", () => end(started, ${CLOSE_ENDED}));
  child.on("close", () => end(started, ${CLOSE_ENDED}));
  return started;
};

/** The ticket's content when it is good, once: the rename is what only one connection can win. */
const redeem = async (ticket, origin) => {
  if (typeof ticket !== "string" || ticket.length > 200) return null;
  const file = join(TERMINAL_TICKETS, createHash("sha256").update(ticket).digest("hex"));
  const taken = file + ".used";
  try {
    await rename(file, taken);
    const [{ mtimeMs }, text] = await Promise.all([stat(taken), readFile(taken, "utf8")]);
    const content = JSON.parse(text);
    // Its age by this machine's clock alone, so another clock can't make it live longer.
    const isFresh = Date.now() - mtimeMs < content.validMs;
    return isFresh && content.origin === origin && Object.hasOwn(COMMANDS, content.command) ? content : null;
  } catch {
    return null;
  } finally {
    await unlink(taken).catch(() => {});
  }
};

const size = (value, max, fallback) => (Number.isInteger(value) && value >= 20 && value <= max ? value : fallback);

const server = new WebSocketServer({ port: Number(TERMINAL_PORT), maxPayload: 16 * 1024 });
server.on("connection", (socket, request) => {
  socket.on("error", () => {});
  const refuse = () => socket.close(${CLOSE_REFUSED});
  if (server.clients.size > MAX_CLIENTS) return refuse();
  const waiting = setTimeout(refuse, 5000);

  socket.once("message", async (data) => {
    clearTimeout(waiting);
    let hello;
    try { hello = JSON.parse(data.toString()); } catch { return refuse(); }
    const ticket = await redeem(hello?.ticket, request.headers.origin);
    if (!ticket) return refuse();

    const isStale = session && (session.command !== ticket.command || Date.now() - session.startedAt > ${SESSION_MS});
    if (isStale) end(session, ${CLOSE_ENDED});
    if (socket.readyState !== socket.OPEN) return;
    session ??= start(ticket.command, size(hello.cols, 500, 80), size(hello.rows, 200, 24));
    const mine = session;
    mine.socket?.close(${CLOSE_REPLACED});
    mine.socket = socket;
    if (mine.backlog.length) socket.send(mine.backlog);
    socket.on("message", (typed) => { if (mine.socket === socket) mine.child.stdin.write(typed); });
    socket.on("close", () => { if (mine.socket === socket) mine.socket = null; });
  });
});
setInterval(() => server.clients.forEach((client) => client.ping()), 25_000);
`;
