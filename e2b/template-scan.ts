/**
 * What must not be in the E2B template. e2b/check-template.mts uploads this file
 * and runs it inside the sandbox, so matched values never leave it: it may
 * import only Node built-ins and use only syntax Node can strip.
 *
 * A finding is a path and a kind, never the matched value.
 */
import { existsSync, readFileSync, readdirSync } from "node:fs";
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

/** Published packages' own docs and tests are full of example logins and sample tokens. */
const NOISY_IN_PACKAGES = new Set(["jwt", "bearer", "dsn-password", "npm-auth"]);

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

/** Every kind of finding in one file. Gzip content, such as npm's cached tarballs, is unpacked first. */
export const scanFile = (path: string, content: Buffer, patterns: TokenPattern[]): string[] => {
  const gzipped = content[0] === 0x1f && content[1] === 0x8b;
  const text = (gzipped ? gunzipSync(content) : content).toString("latin1");
  const isPackage = gzipped && path.includes("/.npm/_cacache/");
  const tokens = tokenKinds(text, patterns).filter((label) => !(isPackage && NOISY_IN_PACKAGES.has(label)));
  return [
    ...PATH_RULES.filter(([, rule]) => rule.test(path)).map(([kind]) => kind),
    ...(isLeftover(path) ? ["leftover"] : []),
    ...(PRIVATE_KEY.test(text) ? ["private-key"] : []),
    ...tokens.map((label) => `token:${label}`),
  ];
};

export const scanEnv = (env: Array<[name: string, value: string]>, patterns: TokenPattern[]): Finding[] =>
  env.flatMap(([name, value]) => {
    if (!value) return [];
    const kinds = tokenKinds(value, patterns).map((label) => `token:${label}`);
    if (SECRET_ENV_NAME.test(name)) kinds.push("secret-env");
    return kinds.map((kind) => ({ path: `env:${name}`, kind }));
  });

/** Walks `roots` without following links; a root the image lacks is skipped. */
export const scanTree = (roots: string[], patterns: TokenPattern[], skip: string) => {
  const findings: Finding[] = [];
  let scanned = 0;
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = `${dir}/${entry.name}`;
      if (path === skip) continue;
      if (entry.isDirectory()) {
        if (isLeftover(path)) findings.push({ path, kind: "leftover" });
        walk(path);
      } else if (entry.isFile()) {
        scanned++;
        try {
          findings.push(...scanFile(path, readFileSync(path), patterns).map((kind) => ({ path, kind })));
        } catch {
          // Never pass what could not be read.
          findings.push({ path, kind: "unreadable" });
        }
      } else if (isLeftover(path)) {
        findings.push({ path, kind: "leftover" });
      }
    }
  };
  // Any other failure to list a folder throws: a partial scan must not pass.
  for (const root of roots) if (existsSync(root)) walk(root);
  return { scanned, findings };
};

// Not /usr or /opt: node, npm and yarn ship example keys in their own files.
const ROOTS = ["/home", "/root", "/tmp", "/var/tmp", "/var/log", "/etc", "/usr/local/etc", "/workspace", "/srv", "/app", "/code"];

const readEnviron = (file: string): Array<[string, string]> => {
  try {
    return readFileSync(file, "utf8")
      .split("\0")
      .filter((line) => line.includes("="))
      .map((line) => [line.slice(0, line.indexOf("=")), line.slice(line.indexOf("=") + 1)]);
  } catch {
    return []; // The process exited between the listing and the read.
  }
};

/** `node scan.mts --scan <dir>`, as root, with config.json and user.env in `<dir>`. Prints JSON. */
const main = (dir: string) => {
  const config: Array<{ label: string; source: string; flags: string }> = JSON.parse(
    readFileSync(`${dir}/config.json`, "utf8"),
  );
  const patterns = config.map(({ label, source, flags }) => ({ label, pattern: new RegExp(source, flags) }));
  const environs = [
    `${dir}/user.env`,
    ...readdirSync("/proc").filter((name) => /^\d+$/.test(name)).map((pid) => `/proc/${pid}/environ`),
  ];
  const { scanned, findings } = scanTree(ROOTS, patterns, dir);
  findings.push(...scanEnv(environs.flatMap(readEnviron), patterns));
  const unique = new Map(findings.map((finding) => [`${finding.kind}\t${finding.path}`, finding]));
  console.log(JSON.stringify({ scanned, findings: [...unique.keys()].sort() }));
};

if (process.argv[2] === "--scan") main(process.argv[3]);
