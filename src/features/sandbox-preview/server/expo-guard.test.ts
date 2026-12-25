import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { DEV_COMMAND_ENV, DEV_START_COMMAND } from "./dev-server";
import { EXPO_GUARD_PATH, EXPO_GUARD_SOURCE, expoRequestUrl, expoSocketAllowed } from "./expo-guard";

describe("expoRequestUrl", () => {
  it.each([
    "/", "/?platform=android", "/manifest", "/status", "/logo.png",
    "/node_modules/expo-router/entry.bundle?platform=web&dev=true",
    "/.expo/.virtual-metro-entry.bundle?platform=android",
    "/[metro-project]/src/app/index.bundle?platform=web",
    "/assets/?unstable_path=.%2Fassets%2Fa.png", "/assets/node_modules/x/a.ttf?platform=ios",
  ])("serves what the app loads: %s", (url) => expect(expoRequestUrl("GET", url)).toBe(url));

  it.each([["/settings", "/"], ["/item/4?from=home", "/?from=home"], ["/open-debugger", "/"], ["/symbolicate", "/"], ["/open-stack-frame", "/"], ["/anything-new", "/"]])(
    "answers %s with the app's page", (url, served) => expect(expoRequestUrl("GET", url)).toBe(served));

  it.each([
    ["POST", "/open-stack-frame"], ["POST", "/symbolicate"], ["POST", "/_expo/touch"], ["POST", "/"],
    ["GET", "/_expo/open"], ["GET", "/%5fexpo/x.js"], ["GET", "/json/list"], ["GET", "/json"], ["GET", "/debugger-frontend/rn.html"],
    ["GET", "/entry.map?platform=web"], ["GET", "/entry.assets?platform=web"], ["GET", "/[metro-project]/src/app/index.tsx"],
    ["GET", "/%5Bmetro-watchFolders%5D/0/package.json"], ["GET", "/[metro-project]/a.bundle/b.ts"], ["GET", "//x.js"], ["GET", "/a/../../b.js"], ["GET", "/a/%2e%2e/b.js"], ["GET", "/%"],
  ])("refuses %s %s", (method, url) => expect(expoRequestUrl(method, url)).toBeNull());

  it("opens a socket for hot reload only", () => {
    expect(expoSocketAllowed("/hot")).toBe(true);
    for (const url of ["/message", "/events", "/inspector/debug?device=1", "/inspector/device", "/hot/x", undefined]) expect(expoSocketAllowed(url)).toBe(false);
  });
});

it("is loaded by every start of an Expo project, and by no other", () => {
  const dir = mkdtempSync(join(tmpdir(), "expo-start-"));
  const guard = join(dir, "guard.cjs");
  const options = () => execFileSync("bash", ["-c", DEV_START_COMMAND.replaceAll(EXPO_GUARD_PATH, guard).replaceAll("/tmp/codenaya-dev-server.pgid", join(dir, "pgid"))], {
    cwd: dir, encoding: "utf8", env: { PATH: process.env.PATH, NODE_OPTIONS: "--own", [DEV_COMMAND_ENV]: 'echo "$NODE_OPTIONS"' } as unknown as NodeJS.ProcessEnv,
  }).trim();
  try {
    writeFileSync(join(dir, "package.json"), '{"dependencies":{"expo":"58.1.5"}}');
    expect(options()).toBe("--own");
    writeFileSync(guard, "");
    expect(options()).toBe(`--own --require=${guard}`);
    writeFileSync(join(dir, "package.json"), '{"dependencies":{"vite":"7.0.0"}}');
    expect(options()).toBe("--own");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

it("guards a real Node server it is loaded into", () => {
  const dir = mkdtempSync(join(tmpdir(), "expo-guard-"));
  const guard = join(dir, "guard.cjs");
  writeFileSync(guard, EXPO_GUARD_SOURCE);
  const script = `
    const http = require("node:http");
    const server = http.createServer((req, res) => res.end("served " + req.url));
    server.on("upgrade", (req, socket) => socket.end("HTTP/1.1 101 Switching Protocols\\r\\nConnection: Upgrade\\r\\nUpgrade: websocket\\r\\n\\r\\n"));
    server.listen(0, "127.0.0.1", async () => {
      const { port } = server.address();
      const ask = async (path, method) => { const r = await fetch("http://127.0.0.1:" + port + path, { method }); return r.status + " " + await r.text(); };
      const upgrade = (path) => new Promise((resolve) => http.get({ port, host: "127.0.0.1", path, headers: { Connection: "Upgrade", Upgrade: "websocket" } })
        .on("upgrade", (_res, socket) => { socket.destroy(); resolve("open"); }).on("error", () => resolve("closed")));
      console.log(JSON.stringify([await ask("/a.bundle"), await ask("/settings"), await ask("/_expo/open"), await ask("/", "POST"), await upgrade("/hot"), await upgrade("/events")]));
      process.exit();
    });`;
  try {
    const output = execFileSync(process.execPath, ["--require", guard, "-e", script], { encoding: "utf8", env: {} as NodeJS.ProcessEnv, timeout: 20_000 });
    expect(JSON.parse(output)).toEqual(["200 served /a.bundle", "200 served /", "403 ", "403 ", "open", "closed"]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
