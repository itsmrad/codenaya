import { createHash } from "node:crypto";
import * as fs from "node:fs";
import { gzipSync } from "node:zlib";
import { afterEach, describe, expect, it, vi } from "vitest";

import { DSN_PASSWORD_PATTERN } from "../src/features/integrations/credential-guard";
import { enrichFindings, readImageFacts, safeCacheKey, scanJsonStrings } from "./template-metadata";
import { scanFile } from "./template-scan";

vi.mock("node:fs", async (original) => ({ ...await original<typeof fs>(),
  readFileSync: vi.fn(), readdirSync: vi.fn(), lstatSync: vi.fn(), readlinkSync: vi.fn(), realpathSync: vi.fn(),
}));
const patterns = [{ label: "dsn-password", pattern: DSN_PASSWORD_PATTERN }];
const inspect = (text: string) => scanFile("/usr/share/json-value", Buffer.from(text), patterns);
const hash = (bytes: Buffer, algorithm = "sha256") => createHash(algorithm).update(bytes).digest("hex");
const secret = "npm_" + "a".repeat(36);
const image = (files: Record<string, Buffer | string>, links: Record<string, string> = {}) => {
  const dirs = new Set(["/"]);
  for (const path of [...Object.keys(files), ...Object.keys(links)]) {
    for (let dir = path.slice(0, path.lastIndexOf("/")); dir; dir = dir.slice(0, dir.lastIndexOf("/"))) dirs.add(dir);
  }
  vi.mocked(fs.readFileSync).mockImplementation(((path: string, encoding?: string) => {
    if (!(path in files)) throw new Error(secret);
    const value = files[path];
    const bytes = typeof value === "string" ? Buffer.from(value) : value;
    return encoding ? bytes.toString() : bytes;
  }) as typeof fs.readFileSync);
  vi.mocked(fs.lstatSync).mockImplementation(((path: string) => {
    if (!(path in files) && !(path in links) && !dirs.has(path)) throw new Error(secret);
    return { isFile: () => path in files, isDirectory: () => dirs.has(path), isSymbolicLink: () => path in links };
  }) as typeof fs.lstatSync);
  vi.mocked(fs.readlinkSync).mockImplementation(((path: string) => Buffer.from(links[path])) as typeof fs.readlinkSync);
  vi.mocked(fs.realpathSync).mockImplementation(((path: string) => links[path]) as typeof fs.realpathSync);
  vi.mocked(fs.readdirSync).mockImplementation(((path: string, options?: { withFileTypes?: boolean }) => {
    if (!dirs.has(path)) throw new Error(secret);
    const prefix = `${path}/`;
    const entries = [...dirs, ...Object.keys(files)].filter((entry) => entry.startsWith(prefix) && !entry.slice(prefix.length).includes("/"));
    return options?.withFileTypes ? entries.map((entry) => ({ name: entry.slice(prefix.length),
      isFile: () => entry in files, isDirectory: () => dirs.has(entry), isSymbolicLink: () => false })) : entries.map((entry) => entry.slice(prefix.length));
  }) as typeof fs.readdirSync);
};
const enrich = (path: string, kind = "token:npm") => enrichFindings([{ path, kind }], patterns, inspect)[0];
afterEach(() => vi.restoreAllMocks());

describe("offline finding evidence", () => {
  it("hashes link text and the target file without returning its contents", () => {
    image({ "/usr/file": secret }, { "/usr/link": "/usr/file" });
    expect(enrich("/usr/link")).toMatchObject({ fileType: "symlink", sha256: hash(Buffer.from("/usr/file")),
      linkTarget: "/usr/file", targetPath: "/usr/file", targetSha256: hash(Buffer.from(secret)) });
    expect(JSON.stringify(enrich("/usr/link"))).not.toContain(secret);
  });
  it("retains unreadable findings with explicit missing metadata", () => {
    image({});
    expect(enrich("/usr/unreadable", "unreadable")).toMatchObject({ kind: "unreadable", sha256: null, metadataError: "unreadable" });
    expect(JSON.stringify(enrich("/usr/unreadable"))).not.toContain(secret);
  });
  it("attaches sanitized index URLs and verifies original cache blob bytes against their path", () => {
    const bytes = gzipSync(secret);
    const hex = hash(bytes, "sha512");
    const integrity = `sha512-${Buffer.from(hex, "hex").toString("base64")}`;
    const root = "/home/user/.npm/_cacache";
    const path = `${root}/content-v2/sha512/${hex.slice(0, 2)}/${hex.slice(2, 4)}/${hex.slice(4)}`;
    const index = `${root}/index-v5/aa/bb/entry`;
    image({ [path]: bytes, [index]: `checksum\t${JSON.stringify({ integrity, key: `make-fetch-happen:request-cache:https://user:${secret}@registry.npmjs.org/pkg?token=${secret}#private` })}\n` });
    const finding = enrich(path);
    expect(finding).toMatchObject({ sha256: hash(bytes), cache: { matchesPath: true, sha512: hex, pathSha512: hex,
      indexStatus: "matched", entries: [{ key: "https://registry.npmjs.org/pkg", integrity }], indexErrors: [] } });
    expect(JSON.stringify(finding)).not.toContain(secret);
    image({ [path]: "changed", [index]: "" });
    expect(enrich(path).cache).toMatchObject({ matchesPath: false, indexStatus: "no-index-entry", entries: [] });
    image({ [path]: bytes });
    expect(enrich(path).cache).toMatchObject({ indexStatus: "incomplete", indexErrors: [{ kind: "cache-index-unreadable" }] });
  });
  it("distinguishes JSON cross-field matches from matches within one value without dropping either finding", () => {
    const listing = { versions: { "1.0.0": { storage: "s3://npm-registry-packages" }, "2.0.0": { _id: "@scope/pkg" } } };
    const bytes = Buffer.from(JSON.stringify(listing));
    expect(inspect(bytes.toString())).toContain("token:dsn-password");
    expect(scanJsonStrings(bytes, inspect)?.["token:dsn-password"]).toBeUndefined();
    const root = "/home/user/.npm/_cacache";
    const path = `${root}/content-v2/sha512/aa/bb/${"c".repeat(124)}`;
    image({ [path]: bytes });
    expect(enrich(path, "token:dsn-password")).toMatchObject({ kind: "token:dsn-password", json: { matchingKeys: 0, matchingValues: 0, versionKeys: [] } });
    const real = Buffer.from(JSON.stringify({ versions: { "2.0.0": { value: "postgres://user:password@host/db", [secret]: secret } } }));
    image({ [path]: real });
    expect(enrich(path, "token:dsn-password").json).toEqual({ matchingKeys: 0, matchingValues: 1, versionKeys: ["2.0.0"] });
    expect(enrich(path).json).toEqual({ matchingKeys: 1, matchingValues: 1, versionKeys: ["2.0.0"] });
    expect(JSON.stringify(enrich(path))).not.toContain(secret);
  });
  it("does not emit a secret embedded in a version key or a cache URL path", () => {
    expect(safeCacheKey("https://example.com/postgres://user:password@host", patterns)).toBeNull();
    const aws = "AKIA" + "A".repeat(16);
    const inspectAws = (value: string) => value.includes(aws) ? ["token:aws"] : [];
    const result = scanJsonStrings(Buffer.from(JSON.stringify({ versions: { [`1.0.0-${aws}`]: { value: aws } } })), inspectAws);
    expect(JSON.stringify(result)).not.toContain(aws);
    expect(result?.["token:aws"].versionKeys).toEqual(["[redacted-or-invalid-version-key]"]);
  });
  it("reads only the requested image version fields and records missing facts", () => {
    image({ "/usr/local/lib/node_modules/npm/package.json": JSON.stringify({ version: "10.9.4", other: secret }),
      "/etc/os-release": `NAME=Debian\nVERSION_ID="13"\nSECRET=${secret}\n`, "/etc/debian_version": "13.2\n" });
    expect(readImageFacts()).toEqual({ facts: { node: process.version, npm: "10.9.4", osVersionId: "13", debianVersion: "13.2" }, findings: [] });
    image({});
    expect(readImageFacts().findings).toHaveLength(3);
    expect(JSON.stringify(readImageFacts())).not.toContain(secret);
  });
});
