import * as fs from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";

import { newestCacheCtime, readEnviron, readPackageFiles, scanTree } from "./template-scan";

vi.mock("node:fs", async (original) => ({
  ...await original<typeof fs>(),
  readdirSync: vi.fn(),
  readFileSync: vi.fn(),
  realpathSync: vi.fn(),
  statSync: vi.fn(),
}));

// A fake image only: these tests must never walk the host filesystem.
const image = (files: Record<string, string>, unreadable?: string, links: Record<string, string> = {}) => {
  const dirs = new Set(["/"]);
  for (const path of Object.keys({ ...files, ...links })) {
    for (let parent = path.slice(0, path.lastIndexOf("/")); parent; parent = parent.slice(0, parent.lastIndexOf("/"))) {
      dirs.add(parent);
    }
  }
  vi.mocked(fs.readdirSync).mockImplementation(((dir: string, options?: { withFileTypes?: boolean }) => {
    if (dir === unreadable || !dirs.has(dir)) throw new Error("unreadable fixture");
    const prefix = dir === "/" ? "/" : `${dir}/`;
    const paths = [...dirs, ...Object.keys(files), ...Object.keys(links)].filter((path) => path.startsWith(prefix) && path !== dir && !path.slice(prefix.length).includes("/"));
    return options?.withFileTypes ? paths.map((path) => ({ name: path.slice(prefix.length), isDirectory: () => dirs.has(path),
      isFile: () => path in files, isSymbolicLink: () => path in links })) : paths.map((path) => path.slice(prefix.length));
  }) as typeof fs.readdirSync);
  vi.mocked(fs.readFileSync).mockImplementation(((path: string, encoding?: string) => {
    if (path === unreadable || !(path in files)) throw new Error("unreadable fixture");
    return encoding ? files[path] : Buffer.from(files[path]);
  }) as typeof fs.readFileSync);
  vi.mocked(fs.realpathSync).mockImplementation(((path: string) => {
    if (!(path in links) || !(links[path] in files)) throw new Error("broken fixture link");
    return links[path];
  }) as typeof fs.realpathSync);
  vi.mocked(fs.statSync).mockImplementation(((path: string) => ({ isFile: () => path in links || path in files,
    isDirectory: () => dirs.has(path), ctimeMs: 1000 })) as typeof fs.statSync);
};

const run = () => scanTree(["/"], [], "/tmp/template-check");
afterEach(() => vi.restoreAllMocks());

describe("whole image scan", () => {
  it("fails for an unexpected top-level folder", () => {
    image({ "/private/customer-notes.txt": "private notes" });
    expect(run().findings).toContainEqual({ path: "/private", kind: "leftover" });
  });

  it("fails for an unexplained file in /usr", () => {
    image({ "/usr/share/internal-notes.txt": "private notes" });
    expect(run().findings).toContainEqual({ path: "/usr/share/internal-notes.txt", kind: "unexplained" });
  });

  it("fails for an unreadable folder", () => {
    image({ "/usr/share/hidden/file": "" }, "/usr/share/hidden");
    expect(run().findings).toContainEqual({ path: "/usr/share/hidden", kind: "unreadable" });
  });
});

it("fails for unexplained /opt files, but still scans owned files and known runtimes", () => {
  image({ "/opt/internal.txt": "notes", "/usr/share/owned.txt": "npm_" + "a".repeat(36),
    "/usr/local/lib/node_modules/npm/test.txt": "npm_" + "b".repeat(36) });
  const result = scanTree(["/"], [], "/tmp/template-check", new Set(["/usr/share/owned.txt"]));
  expect(result.findings).toContainEqual({ path: "/opt/internal.txt", kind: "unexplained" });
  expect(result.findings).not.toContainEqual({ path: "/usr/share/owned.txt", kind: "unexplained" });
  expect(result.findings).toContainEqual({ path: "/usr/share/owned.txt", kind: "token:npm" });
  expect(result.findings).toContainEqual({ path: "/usr/local/lib/node_modules/npm/test.txt", kind: "token:npm" });
});
it("covers other root folders and /home while skipping only virtual trees and its fresh folder", () => {
  image({ "/mnt/.env": "", "/home/other/note": "", "/proc/1/file": "", "/sys/file": "", "/dev/file": "",
    "/tmp/template-check/config.json": "npm_" + "a".repeat(36) });
  expect(run().findings).toEqual(expect.arrayContaining([
    { path: "/mnt/.env", kind: "env-file" }, { path: "/home/other", kind: "leftover" },
  ]));
  expect(run().findings.some(({ path }) => /^\/(?:proc|sys|dev)\//.test(path) || path.includes("template-check"))).toBe(false);
});
it("reports unreadable files and broken links rather than skipping them", () => {
  image({ "/etc/unreadable": "" }, "/etc/unreadable", { "/etc/broken": "/absent" });
  expect(run().findings).toEqual(expect.arrayContaining([
    { path: "/etc/unreadable", kind: "unreadable" }, { path: "/etc/broken", kind: "unreadable" },
  ]));
});
it("applies path rules to links and reports links into excluded trees", () => {
  image({ "/etc/ordinary": "", "/proc/1/environ": "" }, undefined,
    { "/etc/.env": "/etc/ordinary", "/etc/leak": "/proc/1/environ" });
  expect(run().findings).toEqual(expect.arrayContaining([
    { path: "/etc/.env", kind: "env-file" }, { path: "/etc/leak", kind: "excluded-link" },
  ]));
});
it("requires readable Debian package lists and normalizes merged-/usr ownership", () => {
  image({ "/var/lib/dpkg/info/pkg.list": "/bin/sh\n/usr/share/doc/pkg/copyright\n" });
  expect(readPackageFiles()).toEqual(new Set(["/usr/bin/sh", "/usr/share/doc/pkg/copyright"]));
  image({ "/var/lib/dpkg/info/pkg.list": "" }, "/var/lib/dpkg/info/pkg.list");
  expect(() => readPackageFiles()).toThrow();
  image({ "/var/lib/dpkg/info/empty": "" });
  expect(() => readPackageFiles()).toThrow("No Debian package file lists");
});
it("never silently returns an empty environment for a failed read", () => {
  image({ "/proc/1/environ": "" }, "/proc/1/environ");
  expect(() => readEnviron("/proc/1/environ")).toThrow();
});
it("measures cache ctime and rejects empty, missing, unreadable or linked caches", () => {
  image({ "/home/user/.npm/_cacache/file": "" });
  expect(newestCacheCtime()).toBe(1000);
  image({ "/home/user/.npm/a": "", "/home/user/.npm/nested/b": "" });
  vi.mocked(fs.statSync).mockImplementation(((path: string) => ({ ctimeMs: path.endsWith("/b") ? 2000 : 1000,
    mtimeMs: path.endsWith("/b") ? 0 : 9000 })) as typeof fs.statSync);
  expect(newestCacheCtime()).toBe(2000);
  vi.mocked(fs.readdirSync).mockReturnValue([]);
  expect(newestCacheCtime()).toBe(null);
  image({ "/home/user/other": "" });
  expect(() => newestCacheCtime()).toThrow();
  image({ "/home/user/.npm/file": "" }, "/home/user/.npm");
  expect(() => newestCacheCtime()).toThrow();
  image({ "/home/user/.npm/file": "" }, undefined, { "/home/user/.npm/link": "/home/user/.npm/file" });
  expect(() => newestCacheCtime()).toThrow("Unexpected cache entry");
});
