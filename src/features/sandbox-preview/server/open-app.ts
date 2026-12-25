import { z } from "zod";

import { MAX_CHAT_IMAGE_BYTES } from "@/features/conversations/chat-images";

import type { Framework } from "../utils/framework";
import { BROWSER_SOURCE, LINKED_PAGES_SOURCE, OPEN_APP_SOURCE, PICTURE_PAGE_SOURCE, PROVE_POINT_SOURCE, TRY_STEPS_SOURCE } from "./open-app-script";
import { quote } from "./provider/helpers";
import type { Sandbox } from "./provider/types";

/**
 * Opens the app an agent just built, as a visitor would: serves the production
 * build in the sandbox, asks for the first page and, when the sandbox's image
 * has a browser, loads it there and collects what goes wrong. The agent can also
 * name a few steps to try there: a click, some typing, Enter, a choice, a text to look for.
 * With the time left, the pages linked from the first one are opened as well.
 *
 * A failure costs the user a repair, so only what the code is clearly at fault
 * for is one. Everything the page or the server printed is untrusted.
 */

/** Serving, asking and looking together; the script stops itself after this. */
const OPEN_BUDGET_MS = 30_000;
/** On top of that for the steps to try. */
const TRY_BUDGET_MS = 20_000;
/** On top of that for the points to prove: each, and all together. */
const POINT_BUDGET_MS = 10_000;
const POINTS_BUDGET_MS = 40_000;
/** On top of that for the pages to take a picture of: each, and all together. */
const PAGE_BUDGET_MS = 8_000;
const PAGES_BUDGET_MS = 25_000;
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
  expo: 'exec npx expo serve --port "$PORT"',
};

export const MAX_TRY_STEPS = 8;

export const tryStepSchema = z.object({
  action: z.enum(["click", "type", "enter", "choose", "look"]),
  target: z.string().min(1).max(200).describe(
    "click: the words on the button, link or checkbox. type: the field's label or placeholder. enter: the same, to press Enter in that field. choose: the label of a select element; open any other dropdown with a click and click the option. look: a text the page must show now",
  ),
  text: z.string().max(500).optional().describe("type: what to type, it replaces what is in the field. choose: the words of the option. Leave out for the others"),
});
export type TryStep = z.infer<typeof tryStepSchema>;

const exceptionsSchema = z.array(z.object({ text: z.string(), url: z.string() }));
/** Why a step did not work, in our own words. */
const STEP_PROBLEMS = {
  missing: "not found on the page",
  disabled: "it is disabled",
  covered: "something else lies on top of it",
  refused: "the field stayed empty",
  option: "it has no such option",
  left: "the app had gone to another site, where nothing is tried",
  unanswered: "the page did not answer",
};

/** Why there is no picture of a page, in our own words. */
const PAGE_PROBLEMS = {
  blank: "The page stays blank.",
  left: "The page leads to another site.",
  status: "The app has no such page, or it answers with an error.",
  late: "The page did not open in time.",
};

const triedSchema = z.array(z.object({
  problem: z.enum(["missing", "disabled", "covered", "refused", "option", "left", "unanswered"]).optional(),
  /** The page's text, or the names of its controls. */
  saw: z.string().optional(),
}));

const pointProbeSchema = z.object({
  /** False when it ran out of time, or was never started. */
  done: z.boolean(),
  tried: triedSchema,
  /** The text the last step looks for was there before the first one. */
  before: z.boolean().optional(),
  thrown: exceptionsSchema.optional(),
  pictured: z.boolean().optional(),
});
type PointProbe = z.infer<typeof pointProbeSchema>;

const pageProbeSchema = z.object({
  exceptions: exceptionsSchema,
  /** Errors the page only wrote to the console. */
  logged: exceptionsSchema.optional(),
  /** What an error boundary's screen says, when it is up. */
  errorScreen: z.string().optional(),
  failedAssets: z.array(z.string()),
  /** Null when it could not be told. */
  visible: z.boolean().nullable(),
});

const probeSchema = z.object({
  /** Absent when nothing answered. */
  status: z.number().int().optional(),
  /** The end of the server's output, when it did not answer or answered with an error. */
  log: z.string().optional(),
  /** Absent without a browser, or when it did not finish. */
  page: pageProbeSchema.optional(),
  /** The pages the first one links to; without `page` when it was not opened in time. */
  links: z.array(z.object({ path: z.string().max(200), page: pageProbeSchema.optional() })).max(5).optional(),
  /** The steps that were tried, in order. Absent when none was. */
  tried: triedSchema.optional(),
  /** What the page threw during the steps. */
  thrown: exceptionsSchema.optional(),
  /** A picture of the page after the steps was saved. */
  pictured: z.boolean().optional(),
  /** So was one of the first page, before them. */
  covered: z.boolean().optional(),
  /** What came of each point, in order. Absent when none was tried. */
  points: z.array(pointProbeSchema).optional(),
  /** What came of each page to take a picture of, in order. Absent when there was none, or no browser. */
  pages: z.array(z.object({ problem: z.enum(["blank", "left", "status", "late"]).optional() })).optional(),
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
  /** The pages linked from the first one: how many work, and the paths there was no time for. Absent when there are none. */
  links?: { working: number; late: string[] };
  /** Absent when no step was tried. */
  tried?: TriedSteps;
  /** The first page as it opened, as a JPEG; only when asked for, and of an app that works. */
  cover?: Uint8Array;
  /** One for each point given, in order. Absent when the page was not seen in a browser. */
  points?: PointOutcome[];
  /** One for each page given, in order. Absent when the app was not seen in a browser. */
  pages?: PageOutcome[];
}

/** A page's picture as a JPEG, or why there is none, in our own words. */
export type PageOutcome = { picture: Uint8Array } | { note: string };

export interface PointOutcome {
  status: "verified" | "failed" | "unchecked";
  /** Why it is not verified, in our own words: nothing the page said. */
  note?: string;
  /** The page after its last step, as a JPEG. */
  picture?: Uint8Array;
}

interface TriedSteps {
  worked: number;
  total: number;
  /** One line per step, then what the page threw. Untrusted, not redacted yet. */
  report: string;
  /** The page after the last step, as a JPEG. */
  picture?: Uint8Array;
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

/** What was seen of one page. `name` starts the sentence on what is wrong with it. */
const judgePage = (page: z.infer<typeof pageProbeSchema>, name: string, hasEnvVars: boolean): OpenedApp => {
  const isOwn = ({ text, url }: { text: string; url: string }) => !isFromOutside(url) && !RECOVERED.test(text);
  const logged = (page.logged ?? []).filter(isOwn);
  const details = [...new Set([
    ...page.exceptions.map(({ text }) => text),
    ...logged.map(({ text }) => text),
    ...page.failedAssets.map((asset) => `Did not load: ${asset}`),
  ])].join("\n");
  const problem = (reason: string, text: string, excused = false) => brokenApp(`${name} ${reason}`, text, hasEnvVars, excused);

  if (page.visible === false) return problem("stays blank.", details, page.exceptions.some(({ url }) => isFromOutside(url)));
  // The starter's own words, or any other error boundary's when an error was logged with it.
  if (page.errorScreen && (/something went wrong/i.test(page.errorScreen) || logged.length > 0)) {
    return problem("crashes and shows the app's error screen.", details || page.errorScreen);
  }
  // An app may log an error it dealt with; one of React's own is a crash.
  if (page.exceptions.some(isOwn) || logged.some(({ text }) => /Minified React error/.test(text))) return problem("throws an error while it loads.", details);
  const noted = page.exceptions.length > 0 || page.failedAssets.length > 0;
  return {
    opened: page.visible ? "browser" : "answer",
    failed: false,
    ...(noted ? { reason: `${name} opens, but the browser reported problems.`, details } : {}),
  };
};

const brokenApp = (reason: string, details: string, hasEnvVars: boolean, excused = false): OpenedApp => ({
  opened: null,
  failed: !excused && !hasEnvVars && !NOT_THE_CODE.some((pattern) => pattern.test(details)),
  reason,
  details,
});

/** What a probe's report means for the check. Pure, so every outcome can be tested. */
export const judgeOpenedApp = ({ status, log, page, links = [] }: Probe, hasEnvVars: boolean): OpenedApp => {
  if (status === undefined) {
    return { opened: null, failed: false, reason: "The built app did not answer when it was started for this check.", details: log };
  }
  if (status >= 500) return brokenApp(`The first page answered with HTTP ${status}.`, log ?? "", hasEnvVars);
  if (status >= 400) return { opened: null, failed: false, reason: `The first page answered with HTTP ${status}.` };
  if (!page) return { opened: "answer", failed: false };

  const first = judgePage(page, "The first page", hasEnvVars);
  if (first.opened !== "browser" || links.length === 0) return first;
  const seen = links.flatMap(({ path, page: linked }) => (linked ? [{ path, ...judgePage(linked, "It", hasEnvVars) }] : []));
  const broken = seen.filter(({ opened }) => opened === null);
  const app = {
    ...first,
    links: { working: seen.filter(({ opened }) => opened === "browser").length, late: links.filter((link) => !link.page).map(({ path }) => path) },
  };
  if (broken.length === 0) return app;
  // Those the code is at fault for come first, and alone when there are any.
  const atFault = broken.filter(({ failed }) => failed);
  return {
    ...app,
    failed: atFault.length > 0,
    reason: "The first page opens, but a page it links to does not work.",
    details: (atFault.length > 0 ? atFault : broken).map(({ path, reason, details }) => `${path}: ${reason}\n${details}`).join("\n"),
  };
};

/** What came of each step, for the agent. A step that does not work never fails the check: its words may be the agent's mistake. */
export const reportTriedSteps = (steps: TryStep[], { tried, thrown = [] }: Probe): TriedSteps | undefined => {
  if (!tried) return undefined;
  const lines = steps.map(({ action, target }, index) => {
    const outcome = tried[index];
    const result = !outcome ? "not tried" : outcome.problem ? `DID NOT WORK, ${STEP_PROBLEMS[outcome.problem]}` : "worked";
    const saw = outcome?.saw ? ` (${action === "look" ? "page text" : "on the page"}: ${outcome.saw})` : "";
    return `${index + 1}. ${action} ${JSON.stringify(target)}: ${result}${saw}`;
  });
  const own = thrown.filter(({ text, url }) => !isFromOutside(url) && !RECOVERED.test(text));
  return {
    worked: tried.filter(({ problem }) => !problem).length,
    total: steps.length,
    report: [...lines, ...own.map(({ text }) => `The page threw an error during the steps: ${text}`)].join("\n"),
  };
};

/**
 * Whether a point is true in the app, from what its steps came to. Failed only
 * when they all worked and the text they should bring about never came, or the
 * page broke. Whatever leaves room for doubt is not checked.
 */
export const judgePoint = (steps: TryStep[], probe: PointProbe | undefined, hasEnvVars: boolean): Omit<PointOutcome, "picture"> => {
  const unchecked = (note: string) => ({ status: "unchecked" as const, note });
  if (steps.length === 0) return unchecked("The agent gave no steps for it.");
  if (steps.at(-1)!.action !== "look") return unchecked("The agent's last step did not look for a result.");
  if (!probe?.done) return unchecked("It took too long.");
  const failed = (note: string) =>
    hasEnvVars ? unchecked(`${note} The check runs without the project's environment variables, so that may be why.`) : { status: "failed" as const, note };

  const own = (probe.thrown ?? []).filter(({ text, url }) => !isFromOutside(url) && !RECOVERED.test(text));
  if (own.some(({ text }) => NOT_THE_CODE.some((pattern) => pattern.test(text)))) return unchecked("An outside service or a setting it needs was missing.");
  if (own.length > 0) return failed("The page threw an error during the steps.");

  const at = probe.tried.findIndex(({ problem }) => problem);
  const problem = probe.tried[at]?.problem;
  if (problem === "missing" && at === steps.length - 1) return failed("The text the last step looks for did not come up.");
  if (problem) return unchecked(`Step ${at + 1} could not be done: ${STEP_PROBLEMS[problem]}.`);
  if (probe.tried.length < steps.length) return unchecked("Not every step was tried.");
  if (probe.before) return unchecked("The text the last step looks for was on the page before the steps, so it proves nothing.");
  return { status: "verified" };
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

/** The picture the script saved. The app runs beside it and could have changed the file, so it must look like one. */
const readPicture = async (sandbox: Sandbox, path: string) => {
  const bytes = await sandbox.readFile(path, "bytes", { requestTimeoutMs: OPEN_SLACK_MS }).catch(() => null);
  const isJpeg = bytes?.[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  return isJpeg && bytes.byteLength <= MAX_CHAT_IMAGE_BYTES ? bytes : undefined;
};

/**
 * Opens the production build in `dir`. Never throws, and never fails the check
 * for a reason of our own: the build passed, whatever happens here.
 */
export const openApp = async (
  sandbox: Sandbox,
  dir: string,
  { framework, hasEnvVars, timeLeftMs, steps = [], points = [], pages = [], withCover = false }: {
    framework: Framework; hasEnvVars: boolean; timeLeftMs: number; steps?: TryStep[];
    /** The steps of each point to prove, tried one point after the other. */
    points?: TryStep[][];
    /** Paths of the app to take a picture of. */
    pages?: string[];
    withCover?: boolean;
  },
): Promise<OpenedApp> => {
  if (timeLeftMs < MIN_OPEN_MS) return { opened: null, failed: false, reason: "The check had no time left to open the app." };
  const budgetMs = Math.min(
    OPEN_BUDGET_MS + (steps.length > 0 ? TRY_BUDGET_MS : 0) + (points.length > 0 ? POINTS_BUDGET_MS : 0) + (pages.length > 0 ? PAGES_BUDGET_MS : 0),
    timeLeftMs - OPEN_SLACK_MS,
  );
  const picturePath = `${dir}/.codenaya-picture.jpg`;
  const coverPath = `${dir}/.codenaya-cover.jpg`;
  const options = {
    serve: SERVE_COMMANDS[framework], budgetMs, profile: `${dir}/.codenaya-browser`, picture: picturePath, steps,
    ...(withCover && { cover: coverPath }),
    ...(points.length > 0 ? { points, pointMs: POINT_BUDGET_MS, pointsMs: POINTS_BUDGET_MS } : {}),
    // Within the time the rest leaves: they get none of their own.
    ...(pages.length > 0 ? { pages, pageMs: PAGE_BUDGET_MS, pagesMs: PAGES_BUDGET_MS } : { links: true }),
  };
  const timeoutMs = budgetMs + OPEN_SLACK_MS;
  let probe: Probe | null = null;
  try {
    const script = `${BROWSER_SOURCE}${TRY_STEPS_SOURCE}${points.length > 0 ? PROVE_POINT_SOURCE : ""}${pages.length > 0 ? PICTURE_PAGE_SOURCE : LINKED_PAGES_SOURCE}${OPEN_APP_SOURCE}openApp(${JSON.stringify(options)});`;
    const { stdout } = await sandbox.run(`node -e ${quote(script)}`, { cwd: dir, timeoutMs, requestTimeoutMs: timeoutMs });
    probe = parseProbe(stdout);
  } catch (error) {
    console.error("[open-app] could not open the app", sandbox.id, error instanceof Error ? error.name : typeof error);
  }
  if (!probe) return { opened: null, failed: false, reason: "The app could not be opened for this check.", cutShort: true };
  const result = judgeOpenedApp(probe, hasEnvVars);
  // The port is new each time: without it the same error reads the same.
  const withoutPort = (text: string) => text.replace(/http:\/\/127\.0\.0\.1:\d+/g, "").trim();
  const tried = reportTriedSteps(steps, probe);
  const picture = tried && probe.pictured ? await readPicture(sandbox, picturePath) : undefined;
  const cover = withCover && probe.covered && !result.failed ? await readPicture(sandbox, coverPath) : undefined;
  const provedPoints = probe.points && await Promise.all(points.map(async (pointSteps, index): Promise<PointOutcome> => {
    const outcome = judgePoint(pointSteps, probe.points?.[index], hasEnvVars);
    const shot = probe.points?.[index]?.pictured ? await readPicture(sandbox, `${picturePath}.${index}`) : undefined;
    return { ...outcome, ...(shot ? { picture: shot } : {}) };
  }));
  const pageOutcomes = probe.pages && await Promise.all(pages.map(async (_, index): Promise<PageOutcome> => {
    const outcome = probe.pages?.[index];
    if (!outcome || outcome.problem) return { note: PAGE_PROBLEMS[outcome?.problem ?? "late"] };
    const shot = await readPicture(sandbox, `${picturePath}.page${index}`);
    return shot ? { picture: shot } : { note: "The picture could not be saved." };
  }));
  return {
    ...result,
    ...(cover && { cover }),
    ...(pageOutcomes ? { pages: pageOutcomes } : {}),
    ...(provedPoints ? { points: provedPoints } : {}),
    details: (result.details && withoutPort(result.details)) || undefined,
    ...(tried ? { tried: { ...tried, report: withoutPort(tried.report), ...(picture ? { picture } : {}) } } : {}),
  };
};
