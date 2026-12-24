import { z } from "zod";

import type { Framework } from "../utils/framework";
import { BROWSER_SOURCE, OPEN_APP_SOURCE } from "./open-app-script";
import { quote } from "./provider/helpers";
import type { Sandbox } from "./provider/types";

/**
 * Opens the app an agent just built, as a visitor would: serves the production
 * build in the sandbox, asks for the first page and, when the sandbox's image
 * has a browser, loads it there and collects what goes wrong.
 *
 * A failure costs the user a repair, so only what the code is clearly at fault
 * for is one. Everything the page or the server printed is untrusted.
 */

/** Serving, asking and looking together; the script stops itself after this. */
const OPEN_BUDGET_MS = 30_000;
/** For the script to start, kill what it started and answer. */
const OPEN_SLACK_MS = 5_000;
/** With less time than this the app would hardly have started. */
const MIN_OPEN_MS = 15_000;
const MAX_REPORT_LENGTH = 100_000;

/** Starts the build on $PORT. None of these is the preview's dev server, and none reads its port. */
const SERVE_COMMANDS: Record<Framework, string> = {
  vite: 'exec npx vite preview --host 127.0.0.1 --port "$PORT" --strictPort',
  next: 'exec npx next start -H 127.0.0.1 -p "$PORT"',
  // With Nitro the build is a server of its own.
  "tanstack-start":
    "if [ -f .output/server/index.mjs ]; then exec node .output/server/index.mjs; " +
    'else exec npx vite preview --host 127.0.0.1 --port "$PORT" --strictPort; fi',
};

const probeSchema = z.object({
  /** Absent when nothing answered. */
  status: z.number().int().optional(),
  /** The end of the server's output, when it did not answer or answered with an error. */
  log: z.string().optional(),
  /** Absent without a browser, or when it did not finish. */
  page: z.object({
    exceptions: z.array(z.object({ text: z.string(), url: z.string() })),
    failedAssets: z.array(z.string()),
    /** Null when it could not be told. */
    visible: z.boolean().nullable(),
  }).optional(),
});
type Probe = z.infer<typeof probeSchema>;

export interface OpenedApp {
  /** How the first page was seen to work: in a browser, only by its answer, or not at all. */
  opened: "browser" | "answer" | null;
  /** The code is at fault. */
  failed: boolean;
  /** Our own words on what was seen, when it was not simply fine. */
  reason?: string;
  /** Untrusted output behind `reason`, not redacted yet. */
  details?: string;
  /** The script did not end by itself, so what it started may still run. */
  cutShort?: boolean;
}

const SETUP = String.raw`(?:\w*url|\w+key|(?:api|publishable|secret|public|anon|access|auth)[ _-]key|(?:access|auth|api)[ _-]?token|credentials?|\w*secret|endpoint|dsn|project ?id)`;
/** Errors of a missing variable, an unreachable service, or a browser with no screen, sound card or permissions. */
const NOT_THE_CODE = [
  /process\.env|import\.meta\.env|\benv(?:ironment)?[ _-]?var|\.env\b/i,
  /\b[A-Z0-9]+(?:_[A-Z0-9]+)*_(?:KEY|SECRET|TOKEN|URL|URI|DSN|HOST|ID|PASSWORD)\b/,
  new RegExp(String.raw`\b${SETUP}\b[^.\n]{0,60}\b(?:missing|required|not (?:set|provided|found|configured|valid)|invalid|empty)\b`, "i"),
  new RegExp(String.raw`\b(?:missing|required|invalid|no|provide)\b[^.\n]{0,60}\b${SETUP}\b`, "i"),
  /Failed to fetch|fetch failed|Network ?Error|Load failed|net::ERR_|getaddrinfo|socket hang up|timed? ?out/i,
  /\b(?:ECONNREFUSED|ECONNRESET|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|ENETUNREACH)\b/,
  /WebSocket|WebGL|WebGPU|AudioContext|mediaDevices|NotAllowedError|NotSupportedError/,
];
/** Reported as uncaught although the page goes on: React rendered again after a mismatch, or the browser moved on. */
const RECOVERED = /Minified React error #(?:418|419|421|422|423|425)\b|[Hh]ydrat|ResizeObserver loop|AbortError/;

/** Whether an exception came from another site's script, such as an analytics tag. */
const isFromOutside = (url: string) => /^https?:/.test(url) && !url.startsWith("http://127.0.0.1:");

/** What a probe's report means for the check. Pure, so every outcome can be tested. */
export const judgeOpenedApp = ({ status, log, page }: Probe, hasEnvVars: boolean): OpenedApp => {
  const problem = (reason: string, details: string, excused = false): OpenedApp => ({
    opened: null,
    failed: !excused && !hasEnvVars && !NOT_THE_CODE.some((pattern) => pattern.test(details)),
    reason,
    details,
  });
  if (status === undefined) {
    return { opened: null, failed: false, reason: "The built app did not answer when it was started for this check.", details: log };
  }
  if (status >= 500) return problem(`The first page answered with HTTP ${status}.`, log ?? "");
  if (status >= 400) return { opened: null, failed: false, reason: `The first page answered with HTTP ${status}.` };
  if (!page) return { opened: "answer", failed: false };

  const details = [
    ...page.exceptions.map(({ text }) => text),
    ...page.failedAssets.map((asset) => `Did not load: ${asset}`),
  ].join("\n");
  const outside = page.exceptions.some(({ url }) => isFromOutside(url));
  if (page.visible === false) return problem("The first page stays blank.", details, outside);
  const own = page.exceptions.filter(({ text, url }) => !isFromOutside(url) && !RECOVERED.test(text));
  if (own.length > 0) return problem("The first page throws an error while it loads.", details);
  return {
    opened: page.visible ? "browser" : "answer",
    failed: false,
    ...(details ? { reason: "The first page opens, but the browser reported problems.", details } : {}),
  };
};

/** The script's one JSON line, or null. The app can't write to that output, but its text is inside. */
export const parseProbe = (stdout: string): Probe | null => {
  const line = stdout.trim().split("\n").at(-1) ?? "";
  if (line.length > MAX_REPORT_LENGTH) return null;
  try {
    return probeSchema.safeParse(JSON.parse(line)).data ?? null;
  } catch {
    return null;
  }
};

/**
 * Opens the production build in `dir`. Never throws, and never fails the check
 * for a reason of our own: the build passed, whatever happens here.
 */
export const openApp = async (
  sandbox: Sandbox,
  dir: string,
  { framework, hasEnvVars, timeLeftMs }: { framework: Framework; hasEnvVars: boolean; timeLeftMs: number },
): Promise<OpenedApp> => {
  if (timeLeftMs < MIN_OPEN_MS) return { opened: null, failed: false, reason: "The check had no time left to open the app." };
  const budgetMs = Math.min(OPEN_BUDGET_MS, timeLeftMs - OPEN_SLACK_MS);
  const options = { serve: SERVE_COMMANDS[framework], budgetMs, profile: `${dir}/.codenaya-browser` };
  const timeoutMs = budgetMs + OPEN_SLACK_MS;
  let probe: Probe | null = null;
  try {
    const script = `${BROWSER_SOURCE}${OPEN_APP_SOURCE}openApp(${JSON.stringify(options)});`;
    const { stdout } = await sandbox.run(`node -e ${quote(script)}`, { cwd: dir, timeoutMs, requestTimeoutMs: timeoutMs });
    probe = parseProbe(stdout);
  } catch (error) {
    console.error("[open-app] could not open the app", sandbox.id, error instanceof Error ? error.name : typeof error);
  }
  if (!probe) return { opened: null, failed: false, reason: "The app could not be opened for this check.", cutShort: true };
  const result = judgeOpenedApp(probe, hasEnvVars);
  // The port is new each time: without it the same error reads the same.
  return { ...result, details: result.details?.replace(/http:\/\/127\.0\.0\.1:\d+/g, "").trim() || undefined };
};
