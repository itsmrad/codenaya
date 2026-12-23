/** Uploaded beside the scanner. Only metadata and digests may leave the image. */
import { createHash } from "node:crypto";
import { lstatSync, readFileSync, readdirSync, readlinkSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";

import type { Finding, TokenPattern } from "./template-scan";

const digest = (bytes: Buffer, algorithm = "sha256") => createHash(algorithm).update(bytes).digest("hex");
const virtual = (path: string) => /^\/(?:proc|sys|dev)(?:\/|$)/.test(path);
const contentPath = /^(.+\/\.npm\/_cacache)\/content-v2\/sha512\/([a-f0-9]{2})\/([a-f0-9]{2})\/([a-f0-9]{124})$/;
type CacheEntry = { key: string | null; integrity: string };
type Index = { entries: Map<string, CacheEntry[]>; errors: Finding[] };
export type FindingMetadata = {
  sha256: string | null;
  fileType?: string;
  linkTarget?: string;
  targetPath?: string;
  targetSha256?: string | null;
  metadataError?: string;
  cache?: { sha512: string; pathSha512: string | null; matchesPath: boolean; indexStatus: string; entries: CacheEntry[]; indexErrors: Finding[] };
};
export type JsonRuleMatch = { matchingKeys: number; matchingValues: number; versionKeys: string[] };
export type ReportFinding = Finding & FindingMetadata & { json?: JsonRuleMatch };

/** Separate strings distinguish real matches from regexes spanning JSON fields. */
export const scanJsonStrings = (bytes: Buffer, inspect: (text: string) => string[]): Record<string, JsonRuleMatch> | null => {
  let parsed: unknown;
  try {
    parsed = JSON.parse((bytes[0] === 0x1f && bytes[1] === 0x8b ? gunzipSync(bytes) : bytes).toString("utf8"));
  } catch {
    return null; // Tarballs and other non-JSON cache blobs retain their original findings.
  }
  const result: Record<string, JsonRuleMatch> = {};
  const record = (text: string, key: boolean, version: string | null) => {
    for (const kind of new Set(inspect(text))) {
      const match = result[kind] ??= { matchingKeys: 0, matchingValues: 0, versionKeys: [] };
      if (key) match.matchingKeys++; else match.matchingValues++;
      if (version && !match.versionKeys.includes(version)) match.versionKeys.push(version);
    }
  };
  const visit = (value: unknown, version: string | null, versions = false) => {
    if (typeof value === "string") record(value, false, version);
    else if (value && typeof value === "object") {
      for (const [key, child] of Object.entries(value)) {
        const current = !versions ? version : /^\d+\.\d+\.\d+(?:[-+][A-Za-z0-9.-]+)?$/.test(key) && !inspect(key).length ? key : "[redacted-or-invalid-version-key]";
        record(key, true, current);
        visit(child, current, key === "versions");
      }
    }
  };
  visit(parsed, null);
  return result;
};

/** Cache keys may contain authentication. Keep only a sanitized registry URL. */
export const safeCacheKey = (key: string, patterns: TokenPattern[]) => {
  try {
    const start = key.search(/https?:\/\//);
    if (start < 0) return null;
    const url = new URL(key.slice(start));
    url.username = "";
    url.password = "";
    url.search = "";
    url.hash = "";
    const value = url.href;
    if (patterns.some(({ pattern }) => new RegExp(pattern.source, pattern.flags.replace("g", "")).test(decodeURIComponent(value)))) return null;
    return value;
  } catch {
    return null;
  }
};

const readIndex = (root: string, patterns: TokenPattern[]): Index => {
  const result: Index = { entries: new Map(), errors: [] };
  const walk = (dir: string) => {
    try {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const path = join(dir, entry.name);
        if (entry.isDirectory()) { walk(path); continue; }
        try {
          if (!entry.isFile()) throw new Error();
          for (const line of readFileSync(path, "utf8").split("\n").filter(Boolean)) {
            const tab = line.indexOf("\t");
            if (tab < 0) throw new Error();
            const item = JSON.parse(line.slice(tab + 1));
            if (item.integrity === null) continue; // npm index tombstone, not a blob reference.
            if (typeof item.key !== "string" || !/^sha512-[A-Za-z0-9+/]{86}==$/.test(item.integrity)) throw new Error();
            const hash = Buffer.from(item.integrity.slice(7), "base64").toString("hex");
            const entries = result.entries.get(hash) ?? [];
            entries.push({ key: safeCacheKey(item.key, patterns), integrity: item.integrity });
            result.entries.set(hash, entries);
          }
        } catch {
          result.errors.push({ path, kind: "cache-index-unreadable-or-invalid" });
        }
      }
    } catch {
      result.errors.push({ path: dir, kind: "cache-index-unreadable" });
    }
  };
  walk(`${root}/index-v5`);
  return result;
};

/** Hash original bytes, including compressed blobs. Never hash an environment value. */
export const enrichFindings = (findings: Finding[], patterns: TokenPattern[], inspect: (text: string) => string[]): ReportFinding[] => {
  const metadata = new Map<string, FindingMetadata>();
  const indexes = new Map<string, Index>();
  const jsonMatches = new Map<string, Record<string, JsonRuleMatch>>();
  return findings.map((finding) => {
    const { path } = finding;
    if (!metadata.has(path)) {
      const info: FindingMetadata = { sha256: null };
      metadata.set(path, info);
      try {
        if (path.startsWith("env:") || virtual(path)) info.fileType = "environment-or-virtual";
        else {
          const stat = lstatSync(path);
          if (stat.isSymbolicLink()) {
            info.fileType = "symlink";
            const target = readlinkSync(path, { encoding: "buffer" });
            info.sha256 = digest(target); // For a link, its own bytes are its link text.
            info.linkTarget = target.toString("utf8");
            info.targetPath = realpathSync(path);
            info.targetSha256 = null;
            if (!virtual(info.targetPath) && lstatSync(info.targetPath).isFile()) info.targetSha256 = digest(readFileSync(info.targetPath));
          } else if (stat.isFile()) {
            info.fileType = "file";
            const bytes = readFileSync(path);
            info.sha256 = digest(bytes);
            if (path.includes("/.npm/_cacache/content-v2/")) {
              const strings = scanJsonStrings(bytes, inspect);
              if (strings) jsonMatches.set(path, strings);
              const match = contentPath.exec(path);
              const root = path.slice(0, path.indexOf("/content-v2/"));
              if (!indexes.has(root)) indexes.set(root, readIndex(root, patterns));
              const index = indexes.get(root)!;
              const sha512 = digest(bytes, "sha512");
              const pathSha512 = match ? match.slice(2).join("") : null;
              const entries = pathSha512 ? index.entries.get(pathSha512) ?? [] : [];
              info.cache = { sha512, pathSha512, matchesPath: sha512 === pathSha512,
                indexStatus: index.errors.length ? "incomplete" : entries.length ? "matched" : "no-index-entry",
                entries, indexErrors: index.errors };
            }
          } else info.fileType = stat.isDirectory() ? "directory" : "special";
        }
      } catch {
        info.metadataError = "unreadable"; // Preserve the original finding even if enrichment fails.
      }
    }
    const strings = jsonMatches.get(path);
    return { ...finding, ...metadata.get(path)!, ...(strings ? { json: strings[finding.kind] ?? { matchingKeys: 0, matchingValues: 0, versionKeys: [] } } : {}) };
  });
};

export const readImageFacts = () => {
  const findings: Finding[] = [];
  const fact = (path: string, parse: (text: string) => string): string | null => {
    try {
      return parse(readFileSync(path, "utf8"));
    } catch {
      findings.push({ path, kind: "image-fact-unreadable-or-invalid" });
      return null;
    }
  };
  const version = (value: unknown): string => {
    if (typeof value !== "string" || !/^(?:\d+(?:\.\d+)*(?:[-+][A-Za-z0-9.-]+)?|[a-z]+(?:\/sid)?)$/.test(value) || value.length > 64) throw new Error();
    return value;
  };
  const facts = {
    node: process.version,
    npm: fact("/usr/local/lib/node_modules/npm/package.json", (text) => version(JSON.parse(text).version)),
    osVersionId: fact("/etc/os-release", (text) => version(/^VERSION_ID=["']?([^\n"']+)["']?$/m.exec(text)?.[1])),
    debianVersion: fact("/etc/debian_version", (text) => version(text.trim())),
  };
  return { facts, findings };
};
