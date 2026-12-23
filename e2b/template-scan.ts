/**
 * What must not be in the E2B template. e2b/check-template.mts uploads this file
 * and its metadata companion and runs them inside the sandbox, so matched
 * values never leave it. Runtime dependencies are Node built-ins only.
 *
 * A finding is a path and a kind, never the matched value.
 */
import { readFileSync, readdirSync, realpathSync, statSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";

export type Finding = { path: string; kind: string };
export type TokenPattern = { label: string; pattern: RegExp };

const PATH_RULES: Array<[kind: string, path: RegExp]> = [
  ["ssh-key", /\/\.ssh\/|\/id_(?:rsa|ed25519|ecdsa|dsa)$|\/ssh_host_\w+_key$/],
  ["git-credentials", /\/\.git-credentials$|\/\.config\/git\/credentials$/],
  ["git-config", /\/\.gitconfig$|\/etc\/gitconfig$|\/\.config\/git\/config$|\/\.git\/config$/],
  ["registry-login", /\/(?:\.?npmrc|\.yarnrc(?:\.yml)?|\.pypirc|\.netrc|\.pgpass|pip\.conf)$|\/\.docker\/config\.json$/],
  [
    "cloud-or-cli-login",
    /\/\.aws\/(?:credentials|config)$|\/\.kube\/config$|\/\.claude\.json$|\/application_default_credentials\.json$|\/\.(?:azure|e2b|vercel|convex|netlify|codex|claude|fly|wrangler|terraform\.d)\/|\/\.config\/(?:gcloud|gh|configstore|netlify|rclone|e2b|vercel|convex|hub)\//,
  ],
  ["shell-history", /\/\.(?:(?:bash|zsh|sh|ash|node_repl|python|psql|mysql|sqlite|rediscli)_history|lesshst|viminfo)$/],
  ["env-file", /\/(?:\.env(?:\.[^/]*)?|[^/]*\.env|\.envrc|\.dev\.vars)$/],
];

/** Folders that should hold nothing but these names. The starter warmup folder is not one (#338). */
const EXPECTED_ENTRIES: Record<string, RegExp> = {
  // Debian's root layout plus E2B's /home/user. Extra mounts are still scanned.
  "": /^(?:bin|boot|dev|etc|home|lib|lib32|lib64|libx32|lost\+found|media|mnt|opt|proc|root|run|sbin|srv|sys|tmp|usr|var)$/,
  "/home": /^user$/,
  "/home/user": /^(?:\.npm|\.bashrc|\.profile|\.bash_logout)$/,
  "/root": /^(?:\.bashrc|\.profile)$/,
  // npm itself leaves node-compile-cache behind; its files are still scanned.
  "/tmp": /^(?:node-compile-cache|\.(?:X11|ICE|XIM|font|Test)-unix|systemd-private-.*)$/,
  "/var/tmp": /^systemd-private-.*$/,
};

// The header alone is a constant in many libraries; a key has a body after it.
const PRIVATE_KEY = /-----BEGIN [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----[\s\S]{0,200}?[A-Za-z0-9+/]{40,}/;

const EXTRA_PATTERNS: TokenPattern[] = [
  { label: "npm", pattern: /\bnpm_[A-Za-z0-9]{36}\b/ },
  { label: "e2b", pattern: /\be2b_[0-9a-f]{40}\b/ },
  { label: "npm-auth", pattern: /_(?:authToken|auth|password)\s*=\s*\S+/ },
];

const SECRET_ENV_NAME = /SECRET|TOKEN|PASSW(?:OR)?D|CREDENTIAL|PRIVATE|SERVICE_ROLE|API_?KEY|ACCESS_KEY|_AUTH$/i;

export const isLeftover = (path: string) => {
  const slash = path.lastIndexOf("/");
  const expected = EXPECTED_ENTRIES[path.slice(0, slash)];
  return expected !== undefined && !expected.test(path.slice(slash + 1));
};

const tokenKinds = (text: string, patterns: TokenPattern[]) =>
  [...patterns, ...EXTRA_PATTERNS]
    // Without `g`, `test` carries no position from one text to the next.
    .filter(({ pattern }) => new RegExp(pattern.source, pattern.flags.replace("g", "")).test(text))
    .map(({ label }) => label);

/** Compile once when checking many individual JSON strings. */
const contentScanner = (patterns: TokenPattern[]) => {
  const tokens = [...patterns, ...EXTRA_PATTERNS].map(({ label, pattern }) => ({ label,
    pattern: new RegExp(pattern.source, pattern.flags.replace("g", "")) }));
  return (text: string) => [...(PRIVATE_KEY.test(text) ? ["private-key"] : []),
    ...tokens.filter(({ pattern }) => pattern.test(text)).map(({ label }) => `token:${label}`)];
};

/** Every kind of finding in one file. Gzip content, such as npm's cached tarballs, is unpacked first. */
export const scanFile = (path: string, content: Buffer, patterns: TokenPattern[]): string[] => {
  const gzipped = content[0] === 0x1f && content[1] === 0x8b;
  const text = (gzipped ? gunzipSync(content) : content).toString("latin1");
  return [
    ...PATH_RULES.filter(([, rule]) => rule.test(path)).map(([kind]) => kind),
    ...(isLeftover(path) ? ["leftover"] : []),
    ...contentScanner(patterns)(text),
  ];
};

export const scanEnv = (env: Array<[name: string, value: string]>, patterns: TokenPattern[]): Finding[] =>
  env.flatMap(([name, value]) => {
    if (!value) return [];
    const kinds = tokenKinds(value, patterns).map((label) => `token:${label}`);
    if (SECRET_ENV_NAME.test(name)) kinds.push("secret-env");
    return kinds.map((kind) => ({ path: `env:${name}`, kind }));
  });

// Kernel/process/device interfaces are not image contents. /run and all other
// tmpfs or mounted paths are intentionally scanned, rather than skipped by type.
const VIRTUAL_ROOTS = ["/proc", "/sys", "/dev"];
const under = (path: string, root: string) => path === root || path.startsWith(`${root}/`);
const isVirtual = (path: string) => VIRTUAL_ROOTS.some((root) => under(path, root));

// These come from the official node:22 image or E2B's sandbox agent. This only
// explains provenance; path and content rules still run on every file here.
const RUNTIME_FILES = /^\/usr\/local\/(?:bin\/(?:node|npm|npx|corepack|yarn|yarnpkg|docker-entrypoint\.sh)$|include\/node\/|lib\/node_modules\/(?:npm|corepack)\/)|^\/opt\/yarn-v\d+\.\d+\.\d+\/|^\/usr\/bin\/envd$/;
const packagePath = (path: string) => path.replace(/^\/(bin|sbin|lib(?:32|64|x32)?)(?=\/)/, "/usr/$1");

/** dpkg's lists are required evidence, not an optional best-effort check. */
export const readPackageFiles = () => {
  const dir = "/var/lib/dpkg/info";
  const lists = readdirSync(dir).filter((name) => name.endsWith(".list"));
  if (!lists.length) throw new Error("No Debian package file lists");
  return new Set(lists.flatMap((name) => readFileSync(`${dir}/${name}`, "utf8").split("\n").filter(Boolean).map(packagePath)));
};

/** Production starts at /; explicit roots let tests use fake images only. */
export const scanTree = (roots: string[], patterns: TokenPattern[], skip: string, owned = new Set<string>()) => {
  const findings: Finding[] = [];
  let scanned = 0;
  const add = (path: string, kind: string) => findings.push({ path, kind });
  const walk = (dir: string) => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      add(dir, "unreadable");
      return;
    }
    for (const entry of entries) {
      const path = join(dir, entry.name);
      if (path === skip || isVirtual(path)) continue;
      // Directory and symlink names need the same path checks as regular files.
      for (const kind of scanFile(path, Buffer.alloc(0), patterns)) add(path, kind);
      if (!entry.isDirectory() && /^\/(?:usr|opt)\//.test(path) && !owned.has(packagePath(path)) && !RUNTIME_FILES.test(path)) {
        add(path, "unexplained");
      }
      try {
        if (entry.isDirectory()) {
          walk(path);
        } else if (entry.isSymbolicLink()) {
          const target = realpathSync(path); // Broken, cyclic and inaccessible links fail.
          // Debian's /etc/mtab is the one intentional link into a kernel view.
          if (path === "/etc/mtab" && /^\/proc\/(?:\d+\/)?mounts$/.test(target)) continue;
          if (isVirtual(target) || under(target, skip)) add(path, "excluded-link");
          else {
            const targetStat = statSync(path);
            if (targetStat.isFile()) {
              scanned++;
              for (const kind of scanFile(path, readFileSync(path), patterns)) add(path, kind);
            } else if (!targetStat.isDirectory()) add(path, "unsupported-entry");
            // Directory targets are visited at their canonical path by the root walk.
          }
        } else if (entry.isFile()) {
          scanned++;
          for (const kind of scanFile(path, readFileSync(path), patterns)) add(path, kind);
        } else {
          add(path, "unsupported-entry"); // Never open a FIFO or device and hang.
        }
      } catch {
        add(path, "unreadable");
      }
    }
  };
  for (const root of roots) walk(root);
  return { scanned, findings };
};

export const readEnviron = (file: string): Array<[string, string]> =>
  readFileSync(file, "utf8")
    .split("\0")
    .filter((line) => line.includes("="))
    .map((line) => [line.slice(0, line.indexOf("=")), line.slice(line.indexOf("=") + 1)]);

/** Read before running npm or scanning: reads change atime, but not ctime. */
export const newestCacheCtime = (dir = "/home/user/.npm"): number | null => {
  let newest: number | null = null;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    const time = entry.isDirectory() ? newestCacheCtime(path) : entry.isFile() ? statSync(path).ctimeMs : NaN;
    if (time !== null && !Number.isFinite(time)) throw new Error("Unexpected cache entry");
    if (time !== null) newest = Math.max(newest ?? time, time);
  }
  return newest;
};

/** `node scan.mts --scan <dir>`, as root, with config.json and user.env in `<dir>`. Prints JSON. */
const main = async (dir: string) => {
  const config: Array<{ label: string; source: string; flags: string }> = JSON.parse(
    readFileSync(`${dir}/config.json`, "utf8"),
  );
  const patterns = config.map(({ label, source, flags }) => ({ label, pattern: new RegExp(source, flags) }));
  const environs = [
    `${dir}/user.env`,
    ...readdirSync("/proc").filter((name) => /^\d+$/.test(name)).map((pid) => `/proc/${pid}/environ`),
  ];
  const { scanned, findings } = scanTree(["/"], patterns, dir, readPackageFiles());
  for (const file of environs) {
    try {
      findings.push(...scanEnv(readEnviron(file), patterns));
    } catch {
      // Even an exited process leaves incomplete evidence; rerun instead of passing.
      findings.push({ path: file, kind: "unreadable" });
    }
  }
  const { enrichFindings, readImageFacts }: typeof import("./template-metadata") =
    await import(new URL("./template-metadata.mts", import.meta.url).href);
  const { facts, findings: factFindings } = readImageFacts();
  findings.push(...factFindings);
  const unique = new Map(findings.map((finding) => [`${finding.kind}\t${finding.path}`, finding]));
  console.log(JSON.stringify({ scanned, facts, findings: enrichFindings([...unique.values()], [...patterns, ...EXTRA_PATTERNS], contentScanner(patterns)) }));
};

if (process.argv[2] === "--cache-time") {
  try {
    console.log(JSON.stringify({ ctimeMs: newestCacheCtime() }));
  } catch (error) {
    const name = error instanceof Error ? error.constructor.name : "UnknownError";
    console.log(JSON.stringify({ ctimeMs: null, errorClass: /^[A-Za-z][A-Za-z0-9]{0,63}$/.test(name) ? name : "UnknownError" }));
  }
}
if (process.argv[2] === "--scan") await main(process.argv[3]);
