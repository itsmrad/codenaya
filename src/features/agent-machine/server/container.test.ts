import { execFile, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { promisify } from "node:util";

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import WebSocket from "ws";

import type { RunOptions, Sandbox } from "@/features/sandbox-preview/server/provider/types";

import { CLOSE_ENDED, CLOSE_REFUSED } from "../machine";
import { TICKET_MS, openTerminal, readSignIn, setUpMachine, signOutMachine, stopAgent } from "./machine-commands";
import { MACHINE_DIR, TERMINAL_PORT } from "./setup-script";

// The real commands of our server on a real Linux, in a container made as E2B makes its sandboxes
// (github.com/e2b-dev/infra, provision.sh and configure.sh at e776f13): sudo for "user" without a password,
// an empty root password, an SSH server that takes it, and /usr/local open to all. Needs Docker, so it runs
// only when asked: `npm run test:agent-machine`. It never signs in: past Anthropic's address, a stand-in does.
const exec = promisify(execFile);

const DOCKERFILE = `
FROM node:22
RUN apt-get update -qq && apt-get install -y -qq --no-install-recommends sudo openssh-server sshpass >/dev/null
RUN passwd -d root && useradd -m -s /bin/bash user && usermod -aG sudo user && passwd -d user \
 && echo "user ALL=(ALL:ALL) NOPASSWD: ALL" >> /etc/sudoers && chmod -R 777 /usr/local && mkdir -p /run/sshd /code && chmod 777 /code \
 && touch /etc/inittab && chmod 666 /etc/inittab \\
 && printf 'PermitRootLogin yes\\nPermitEmptyPasswords yes\\nPasswordAuthentication yes\\n' > /etc/ssh/sshd_config.d/00-e2b.conf
CMD ["sh", "-c", "/usr/sbin/sshd; exec sleep infinity"]
`;
const IMAGE = "codenaya-agent-machine-test";
const ORIGIN = "https://codenaya.test";
/** What a login would be. Nothing but the machine's own file may ever hold it. */
const SECRET = `planted-${randomBytes(12).toString("hex")}`;

const docker = (...args: string[]) => exec("docker", args, { maxBuffer: 1e7 });
const containers: string[] = [];
/** Everything our server's commands gave back or were given: what could reach a log. */
const seen: string[] = [];

const inContainer = async (container: string, user: string, command: string, envs: Record<string, string> = {}) => {
  const env = Object.entries(envs).flatMap(([key, value]) => ["-e", `${key}=${value}`]);
  return exec("docker", ["exec", "-u", user, ...env, container, "bash", "-c", command]).then(
    ({ stdout, stderr }) => ({ exitCode: 0, stdout, stderr }),
    (error: { code: number; stdout: string; stderr: string }) => ({ exitCode: error.code, stdout: error.stdout, stderr: error.stderr }),
  );
};

const startContainer = async () => {
  // /usr/local on a volume: changing its owner on Docker's layers would copy all of it.
  const { stdout } = await docker(
    "run", "-v", "/usr/local", "-d", "--rm", "--init", "--sysctl", "net.ipv4.ip_unprivileged_port_start=1024", "-p", `127.0.0.1::${TERMINAL_PORT}`, IMAGE,
  );
  const id = stdout.trim();
  containers.push(id);
  const port = (await docker("port", id, String(TERMINAL_PORT))).stdout.trim().split(":").pop();
  const record = <T>(result: T) => { seen.push(JSON.stringify(result)); return result; };
  const sandbox = {
    provider: "e2b", id,
    run: async (command: string, opts?: RunOptions) => record(await inContainer(id, opts?.user ?? "user", command, opts?.envs)),
    start: async (command: string, opts?: RunOptions) => {
      await docker("exec", "-d", "-u", opts?.user ?? "user", id, "bash", "-c", command);
      return { pid: 1 };
    },
    writeFiles: async (files: { path: string; data: string }[], opts?: { user?: string }) => {
      for (const { path, data } of files) {
        const child = spawn("docker", ["exec", "-i", "-u", opts?.user ?? "user", id, "sh", "-c", `cat > '${path}'`]);
        child.stdin.end(data);
        await new Promise((resolve) => child.on("close", resolve));
      }
    },
    previewUrl: async () => `http://127.0.0.1:${port}`,
  } as unknown as Sandbox;
  return { id, sandbox, asUser: (command: string) => inContainer(id, "user", command), asRoot: (command: string) => inContainer(id, "root", command) };
};

/** A browser's side of the terminal: all it was shown, and the code it was closed with. */
const connect = (url: string, ticket: unknown, origin = ORIGIN) => {
  const socket = new WebSocket(url, { origin });
  const state = { shown: "", closed: undefined as number | undefined, type: (text: string) => socket.send(text), drop: () => socket.terminate() };
  socket.on("open", () => socket.send(JSON.stringify({ ticket, cols: 100, rows: 30 })));
  socket.on("message", (data) => { state.shown += data.toString(); });
  socket.on("close", (code) => { state.closed = code; });
  return state;
};
const until = (check: () => unknown) => expect.poll(check, { timeout: 15_000, interval: 50 });

/** Signs in with any code, keeps the secret as Claude Code does, and names the account in its status, as that does. */
const STAND_IN = `#!/bin/bash
file=$HOME/.claude/.credentials.json
case "$*" in
  "auth login") read -r -p "Paste code here if prompted > " code; mkdir -p "$HOME/.claude"; (umask 077; echo "${SECRET}" > "$file"); echo "Login successful" ;;
  "auth status") echo '{"email":"${SECRET}@example.com"}'; test -f "$file" ;;
  "auth logout") echo "no network"; exit 1 ;;
  *) echo "every sign-in method"; sleep 600 ;;
esac`;

describe.runIf(process.env.AGENT_MACHINE_CONTAINER)("an agent machine in a container", { timeout: 60_000 }, () => {
  let machine: Awaited<ReturnType<typeof startContainer>>;

  beforeAll(async () => {
    const build = spawn("docker", ["build", "-q", "-t", IMAGE, "-"], { stdio: ["pipe", "ignore", "inherit"] });
    build.stdin.end(DOCKERFILE);
    expect(await new Promise((resolve) => build.on("close", resolve))).toBe(0);
    machine = await startContainer();
  }, 180_000);
  afterAll(async () => { if (containers.length) await docker("rm", "-f", ...containers); }, 60_000);

  it("starts as open as E2B's own sandboxes, so the setup has something to close", async () => {
    expect((await machine.asUser("sudo -n cat /etc/shadow")).exitCode).toBe(0);
    expect((await machine.asUser("sshpass -p '' ssh -o StrictHostKeyChecking=no root@127.0.0.1 id -u")).stdout.trim()).toBe("0");
    expect((await machine.asUser("test -w /usr/local/bin/node")).exitCode).toBe(0);
    // The image has no file with a capability, so one is planted: a `cat` with cap_dac_override, which reads everything.
    await machine.asRoot(`cp /bin/cat /usr/bin/planted && python3 -c 'import os, struct
os.setxattr("/usr/bin/planted", "security.capability", struct.pack("<5I", 0x02000001, 1 << 1, 0, 0, 0))'`);
    expect((await machine.asUser("/usr/bin/planted /etc/shadow")).exitCode).toBe(0);
  });

  it("sets itself up once, and says that no envd was there to check", async () => {
    expect(await setUpMachine(machine.sandbox, { needsEnvd: false })).toContain("envd check: not run");
    expect(await setUpMachine(machine.sandbox, { needsEnvd: false })).toBe("");
  });

  it("shows Anthropic's own address from the unmodified Claude Code", async () => {
    expect(await readSignIn(machine.sandbox)).toBe(false);
    const { url, ticket } = await openTerminal(machine.sandbox, { origin: ORIGIN, command: "login" });
    const browser = connect(url, ticket);
    await until(() => browser.shown).toContain("https://claude.ai/oauth/authorize");
    await until(() => browser.shown).toContain("Paste code here");
    await stopAgent(machine.sandbox);
    await until(() => browser.closed).toBeDefined();
  });

  it("signs in through the terminal, and gives our server a yes and nothing else", async () => {
    await machine.asRoot(`rm ${MACHINE_DIR}/claude && cat > ${MACHINE_DIR}/claude <<'X'\n${STAND_IN}\nX\nchmod 755 ${MACHINE_DIR}/claude`);
    const first = await openTerminal(machine.sandbox, { origin: ORIGIN, command: "login" });
    const phone = connect(first.url, first.ticket);
    await until(() => phone.shown).toContain("Paste code");
    // A phone that opens Anthropic's page can lose its connection. The same login must go on.
    phone.drop();
    const second = await openTerminal(machine.sandbox, { origin: ORIGIN, command: "login" });
    const back = connect(second.url, second.ticket);
    await until(() => back.shown).toContain("Paste code");
    back.type("the-code\r");
    await until(() => back.shown).toContain("Login successful");
    await until(() => back.closed).toBe(CLOSE_ENDED);
    expect(await readSignIn(machine.sandbox)).toBe(true);
    expect(seen.join()).not.toContain(SECRET);
    expect(seen.join()).not.toContain("the-code");
    expect((await docker("logs", machine.id)).stdout).toBe("");
  });

  it("refuses every way in that project code has", async () => {
    const login = "/home/agent/.claude/.credentials.json";
    expect((await machine.asRoot(`cat ${login}`)).stdout.trim()).toBe(SECRET);
    const attempts = [
      `cat ${login}`, `/usr/bin/planted ${login}`, "ls /home/agent", `ln -s ${login} /tmp/link && cat /tmp/link`, `cp -r /home/agent /tmp/copy`,
      `sudo -n cat ${login}`, `su root -c 'cat ${login}'`, `su agent -c 'cat ${login}'`, `runuser -u agent cat ${login}`,
      `sshpass -p '' ssh -o StrictHostKeyChecking=no root@127.0.0.1 cat ${login}`,
      "ls /run/agent-machine/tickets", "touch /run/agent-machine/tickets/mine",
      `p=$(pgrep -u agent -f terminal.mjs) && cat /proc/$p/environ`, `p=$(pgrep -u agent -f terminal.mjs) && ls /proc/$p/cwd/`,
      `p=$(pgrep -u agent -f terminal.mjs) && kill -9 $p`,
      `echo x > ${MACHINE_DIR}/recipe/terminal.mjs`, "echo x > /usr/local/bin/node", "echo x >> /etc/inittab", `mv ${MACHINE_DIR} /tmp/`,
      `find / -xdev -perm /6000 -type f 2>/dev/null | grep .`,
      `node -e 'require("net").createServer().on("error",()=>process.exit(1)).listen(${TERMINAL_PORT - 1},()=>process.exit(0))'`,
    ];
    for (const attempt of attempts) {
      const { exitCode, stdout } = await machine.asUser(attempt);
      expect({ attempt, worked: exitCode === 0 || stdout.includes(SECRET) }).toEqual({ attempt, worked: false });
    }
  });

  it("leaves no file with a capability", async () => {
    // It still runs, so it is the capability that is gone and not the file.
    expect((await machine.asUser("/usr/bin/planted /etc/hostname")).exitCode).toBe(0);
    expect((await machine.asRoot(`python3 -c 'import os; print(os.listxattr("/usr/bin/planted"))'`)).stdout.trim()).toBe("[]");
  });

  it("runs the terminal server as agent", async () => {
    expect((await machine.asRoot("ps -o user= -p $(pgrep -f [r]ecipe/terminal.mjs)")).stdout.trim()).toBe("agent");
  });

  it("deletes the login when the user signs out, even if the logout fails", async () => {
    await signOutMachine(machine.sandbox);
    expect(await readSignIn(machine.sandbox)).toBe(false);
    expect((await machine.asRoot(`grep -rl '${SECRET}' /home /tmp /var /run /opt/agent-machine --exclude=claude`)).stdout).toBe("");
  });

  it("runs Claude Code itself for the other sign-in methods", async () => {
    const { url, ticket } = await openTerminal(machine.sandbox, { origin: ORIGIN, command: "other" });
    const browser = connect(url, ticket);
    await until(() => browser.shown).toContain("every sign-in method");
    const used = connect(url, ticket);
    await until(() => used.closed).toBe(CLOSE_REFUSED);
  });

  it("refuses a ticket that is too old, another site's, or made up, and shows them nothing", async () => {
    const terminal = { origin: ORIGIN, command: "other" as const };
    const old = await openTerminal(machine.sandbox, terminal);
    await machine.asRoot(`touch -d '-${TICKET_MS / 1000 + 1} seconds' /run/agent-machine/tickets/*`);
    const visitors = [connect(old.url, old.ticket)];
    await until(() => visitors[0].closed).toBe(CLOSE_REFUSED);
    const { url, ticket } = await openTerminal(machine.sandbox, terminal);
    visitors.push(connect(url, "made-up"), connect(url, "../../../etc/passwd"), connect(url, { a: 1 }), connect(url, ticket, "https://elsewhere.test"));
    for (const visitor of visitors) await until(() => visitor.closed).toBe(CLOSE_REFUSED);
    expect(visitors.map(({ shown }) => shown).join("")).toBe("");
  });

  describe.concurrent("next to an envd", () => {
    /** Stands in for E2B's daemon, which only root starts. */
    const withEnvd = async (status: number) => {
      const other = await startContainer();
      await docker("exec", "-d", "-u", "root", other.id, "node", "-e",
        `require("http").createServer((q,s)=>{s.statusCode=q.headers["x-access-token"]?200:${status};s.end()}).listen(49983)`);
      await until(async () => (await other.asRoot("curl -s localhost:49983")).exitCode).toBe(0);
      return other;
    };

    it("passes when it asks for its token", async ({ expect }) => {
      expect(await setUpMachine((await withEnvd(401)).sandbox)).toContain("envd check: passed");
    });

    it("fails, and leaves nothing to start, when it runs what project code asks", async ({ expect }) => {
      const { sandbox, asRoot } = await withEnvd(200);
      await expect(setUpMachine(sandbox)).rejects.toThrow();
      expect((await asRoot(`cat ${MACHINE_DIR}/version`)).exitCode).not.toBe(0);
    });

    it("fails without one where E2B should have it", async ({ expect }) => {
      await expect(setUpMachine((await startContainer()).sandbox)).rejects.toThrow();
    });
  });
});
