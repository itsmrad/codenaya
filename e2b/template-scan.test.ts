import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";

import { CREDENTIAL_TOKEN_PATTERNS, DSN_PASSWORD_PATTERN } from "../src/features/integrations/credential-guard";

import { scanEnv, scanFile, scanTree } from "./template-scan";

const patterns = [...CREDENTIAL_TOKEN_PATTERNS, { label: "dsn-password", pattern: DSN_PASSWORD_PATTERN }];
const scan = (path: string, content = "") => scanFile(path, Buffer.from(content), patterns);

// Built here, so no line of this file looks like a real credential.
const githubToken = `ghp_${"a1".repeat(18)}`;
const privateKey = `-----BEGIN PRIVATE KEY-----\n${"QUJD".repeat(16)}\n-----END PRIVATE KEY-----\n`;
const dsn = `postgres://app:${"pw".repeat(8)}@db.internal/app`;

describe("scanFile", () => {
  it("passes an ordinary file", () => {
    expect(scan("/home/user/.bashrc", "# ~/.bashrc\nexport PATH=$PATH:/usr/local/bin\n")).toEqual([]);
    expect(scan("/etc/hosts", "127.0.0.1 localhost\n")).toEqual([]);
    expect(scan("/etc/notes", "-----BEGIN PRIVATE KEY-----")).toEqual([]);
  });

  it.each([
    ["ssh-key", "/etc/ssh/ssh_host_ed25519_key"],
    ["git-credentials", "/etc/.git-credentials"],
    ["git-config", "/etc/gitconfig"],
    ["registry-login", "/usr/local/etc/npmrc"],
    ["cloud-or-cli-login", "/etc/.config/gh/hosts.yml"],
    ["shell-history", "/etc/.bash_history"],
    ["env-file", "/srv/.env.local"],
    ["leftover", "/home/user/notes.txt"],
  ])("reports %s by path", (kind, path) => {
    expect(scan(path)).toEqual([kind]);
  });

  it.each([
    ["private-key", privateKey],
    ["token:github", `token ${githubToken}`],
    ["token:dsn-password", dsn],
    ["token:npm", `npm_${"a1".repeat(18)}`],
    ["token:e2b", `e2b_${"0f".repeat(20)}`],
    ["token:npm-auth", "//registry.example.com/:_authToken=abc123"],
  ])("reports %s by content", (kind, content) => {
    expect(scan("/etc/some.conf", content)).toEqual([kind]);
  });

  it("unpacks cached packages for keys and tokens without blanket example exceptions", () => {
    const packed = gzipSync(`${privateKey} ${githubToken} ${dsn}`);
    expect(scanFile("/home/user/.npm/_cacache/content-v2/sha512/ab/cd", packed, patterns)).toEqual([
      "private-key",
      "token:github",
      "token:dsn-password",
    ]);
  });

  it("scans the cache's own entries for logins in URLs", () => {
    expect(scan("/home/user/.npm/_cacache/index-v5/ab/cd", dsn)).toEqual(["token:dsn-password"]);
  });
});

describe("scanEnv", () => {
  it("passes ordinary variables", () => {
    expect(scanEnv([["PATH", "/usr/bin"], ["HOME", "/home/user"], ["API_KEY", ""]], patterns)).toEqual([]);
  });

  it("reports secret-looking names and values by name only", () => {
    expect(scanEnv([["API_KEY", "x"], ["GREETING", githubToken]], patterns)).toEqual([
      { path: "env:API_KEY", kind: "secret-env" },
      { path: "env:GREETING", kind: "token:github" },
    ]);
  });
});

describe("scanTree", () => {
  it("walks folders, counts files, and skips its own folder, and reports missing roots", () => {
    const root = mkdtempSync(join(tmpdir(), "template-scan-")).replaceAll("\\", "/");
    try {
      mkdirSync(`${root}/own`);
      mkdirSync(`${root}/nested`);
      writeFileSync(`${root}/own/config.json`, githubToken);
      writeFileSync(`${root}/nested/a.txt`, githubToken);
      writeFileSync(`${root}/nested/b.txt`, "fine");
      expect(scanTree([root, `${root}/absent`], patterns, `${root}/own`)).toEqual({
        scanned: 2,
        findings: [{ path: `${root}/nested/a.txt`, kind: "token:github" }, { path: `${root}/absent`, kind: "unreadable" }],
      });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
