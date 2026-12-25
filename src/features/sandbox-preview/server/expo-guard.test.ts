import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { DEV_COMMAND_ENV, DEV_START_COMMAND } from "./dev-server";
import { EXPO_GUARD_FAILED, EXPO_GUARD_PATH, EXPO_GUARD_SOURCE, EXPO_NOT_INSTALLED, expoRequestUrl, expoSocketAllowed } from "./expo-guard";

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

describe("a start of the dev server", () => {
  let dir: string;
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "expo-guard-")); });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  const guard = () => join(dir, "guard.cjs");
  const write = (path: string, content: string) => {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), content);
  };
  const start = (command: string, guardPath = guard()) => {
    const { status, stdout, stderr } = spawnSync("bash", ["-c", DEV_START_COMMAND.replaceAll(EXPO_GUARD_PATH, guardPath).replaceAll("/tmp/codenaya-dev-server.pgid", join(dir, "pgid"))], {
      cwd: dir, encoding: "utf8", timeout: 20_000, env: { PATH: process.env.PATH, [DEV_COMMAND_ENV]: command } as unknown as NodeJS.ProcessEnv,
    });
    return { status, stdout: stdout.trim(), stderr };
  };

  it("writes and loads the guard for Expo only, also when the project became one later", () => {
    write("package.json", '{"dependencies":{"vite":"7.0.0"}}');
    expect(start('echo "$NODE_OPTIONS"').stdout).toBe("");
    expect(existsSync(guard())).toBe(false);

    write("package.json", '{"dependencies":{"expo":"58.1.5"}}');
    for (let restart = 0; restart < 2; restart++) {
      expect(start('echo "$NODE_OPTIONS"').stdout).toBe(`--require=${guard()}`);
      expect(readFileSync(guard(), "utf8")).toBe(EXPO_GUARD_SOURCE);
      rmSync(guard());
    }
  });

  it("covers Expo in a workspace", () => {
    write("package.json", "{}");
    write("apps/phone/package.json", '{"dependencies":{"expo":"58.1.5"}}');
    expect(start('echo "$NODE_OPTIONS"').stdout).toBe(`--require=${guard()}`);
  });

  it("does not start Expo when the guard can't be written, and says so", () => {
    write("package.json", '{"dependencies":{"expo":"58.1.5"}}');
    const result = start("echo started", join(dir, "missing", "guard.cjs"));
    expect(result).toMatchObject({ status: 1, stdout: "" });
    expect(result.stderr).toContain(EXPO_GUARD_FAILED);
  });

  const cli = (path: string) => write(path, '#!/usr/bin/env node\n"use strict";\nconsole.log(Object.keys(require.cache).some((file) => file.endsWith("guard.cjs")) ? "guarded" : "open");');

  it.each([
    "node_modules/@expo/cli/build/src/index.js", "node_modules/@expo/cli/build/bin/cli", "apps/phone/node_modules/@expo/cli/build/src/index.js",
    "node_modules/expo/node_modules/@expo/cli/build/src/index.js", "node_modules/.pnpm/@expo+cli@58.1.27/node_modules/@expo/cli/build/src/index.js",
  ])("guards the installed CLI whatever Node options a script sets: %s", (path) => {
    write("package.json", '{"scripts":{"dev":"NODE_OPTIONS=--no-warnings expo start"},"dependencies":{"expo":"58.1.5"}}');
    cli(path);
    for (let restart = 0; restart < 2; restart++) {
      expect(start(`NODE_OPTIONS=--no-warnings node ${path}`)).toMatchObject({ status: 0, stdout: "guarded" });
      expect(readFileSync(join(dir, path), "utf8").match(/guard\.cjs"\);/g)).toHaveLength(1);
    }
    // Without its guard the CLI does not run at all.
    rmSync(guard());
    expect(spawnSync(process.execPath, [join(dir, path)]).status).not.toBe(0);
  });

  it("does not start an Expo that isn't installed in the project, and says so", () => {
    write("package.json", '{"scripts":{"dev":"expo start"},"dependencies":{"expo":"58.1.5"}}');
    expect(start("npm run dev")).toMatchObject({ status: 1, stderr: expect.stringContaining(EXPO_NOT_INSTALLED) });
    cli("node_modules/@expo/cli/build/src/index.js");
    expect(start("echo started")).toMatchObject({ status: 0, stdout: "started" });
    for (const command of ["npx -y expo@latest start --web", "pnpm dlx expo start"]) {
      expect(start(command)).toMatchObject({ status: 1, stdout: "", stderr: expect.stringContaining(EXPO_NOT_INSTALLED) });
    }
  });

  it("leaves a web project alone that has a phone app beside it", () => {
    write("package.json", '{\n"scripts": {\n"dev": "vite",\n"phone": "cd phone && npx expo@latest start"\n}\n}');
    write("phone/package.json", '{"scripts":{"dev":"expo start"},"dependencies":{"expo":"58.1.5"}}');
    expect(start("echo started")).toMatchObject({ status: 0, stdout: "started" });
  });

  it("lets a real server with Expo's CLI answer only what the app loads, and any other server everything", () => {
    write("package.json", '{"dependencies":{"expo":"58.1.5"}}');
    write("node_modules/@expo/cli/index.js", "");
    write("server.js", `
      const http = require("node:http");
      if (process.argv[2]) require("@expo/cli");
      const server = http.createServer((req, res) => res.end("served " + req.url));
      server.on("upgrade", (req, socket) => socket.end("HTTP/1.1 101 Switching Protocols\\r\\nConnection: Upgrade\\r\\nUpgrade: websocket\\r\\n\\r\\n"));
      server.listen(0, "127.0.0.1", async () => {
        const { port } = server.address();
        const ask = async (path, method) => { const r = await fetch("http://127.0.0.1:" + port + path, { method }); return r.status + " " + await r.text(); };
        const upgrade = (path) => new Promise((resolve) => http.get({ port, host: "127.0.0.1", path, headers: { Connection: "Upgrade", Upgrade: "websocket" } })
          .on("upgrade", (_res, socket) => { socket.destroy(); resolve("open"); }).on("error", () => resolve("closed")));
        console.log(JSON.stringify([await ask("/a.bundle"), await ask("/settings"), await ask("/_expo/open"), await ask("/", "POST"), await upgrade("/hot"), await upgrade("/events")]));
        process.exit();
      });`);
    expect(JSON.parse(start("node server.js expo").stdout)).toEqual(["200 served /a.bundle", "200 served /", "403 ", "403 ", "open", "closed"]);
    expect(JSON.parse(start("node server.js").stdout)).toEqual(["200 served /a.bundle", "200 served /settings", "200 served /_expo/open", "200 served /", "open", "open"]);
  });
});
