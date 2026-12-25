import { logTail } from "./app-error";
import type { BootPhase } from "./boot-phase";
import { BOOT_OUT_OF_TIME } from "./boot-stream-end";
import { ANSI_PATTERN } from "./last-log-line";

const TITLES = {
  install: "Couldn't install the app's packages",
  start: "Couldn't start the app",
};

// A hint never repeats the output, which can hold secrets; only an env variable's name.
const OUT_OF_TIME = "It ran out of time. Retry to try again.";
// A step's own failure, in the words of both engines. Anything else (a lost
// connection, a sandbox fault) is not the app's, so no step or cause is named.
const INSTALL_EXITED = / failed with (?:exit )?code -?\d+$/;
const NO_PORT = "Could not detect dev server port";
// The sandbox SDK's and our own wordings; read from the failure, never the app's output.
const TIMED_OUT = /deadline_exceeded|exceeding 'timeoutMs'|timed out|aborted due to timeout/i;

const CAUSES: [RegExp, string][] = [
  [
    /heap out of memory|\bENOMEM\b|ERR_WORKER_OUT_OF_MEMORY|\bexit (?:code|status) 137\b|^Killed\s*$/m,
    "It most likely ran out of memory. Ask the agent to make the app lighter, such as by removing large packages.",
  ],
  [
    /npm (?:ERR!|error) code EBADENGINE\b|Vite requires Node\.js|For Next\.js, Node\.js version|crypto\.hash is not a function/,
    "The app needs a different Node version from the one this preview has. Ask the agent to use package versions that support it.",
  ],
  [
    /npm (?:ERR!|error) code ERESOLVE\b/,
    "Two packages need versions that don't fit together. Ask the agent to fix the versions in package.json.",
  ],
  [
    /npm (?:ERR!|error) code (?:E404|ETARGET)\b|Cannot find (?:package|module) '(?![./~]|@\/)|(?:sh|bash): (?:line )?\d+: [^\n:]+: (?:command )?not found|command not found:/,
    "A package or command the app needs wasn't found. Check that package.json lists it with the right name and version.",
  ],
  [
    /npm (?:ERR!|error) missing script:/i,
    'package.json has no script to start the app, usually "dev". Ask the agent to add it.',
  ],
];

// Case-sensitive: only an upper case name reads as a variable without the word "environment".
const UNSET = /\b[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+['"`]? (?:is (?:not set|required|missing)|must be set)\b/;
const ENV_WORDS =
  /\benv(?:ironment)? var(?:iable)?s?\b.*\b(?:not (?:set|found|defined|provided)|missing|required|undefined)\b|\b(?:missing|required|undefined)\b.*\benv(?:ironment)? var(?:iable)?s?\b/i;
// Apps also log the optional variables they go without, so only an error line counts.
const ERROR_LINE = /error(?: \[\w+\])?:|^\s*error\b/i;
const WARNING = /\b(?:warn(?:ing)?|optional|disabled)\b/i;
// Upper case with an underscore, so a value beside the name is unlikely to pass for one.
const ENV_NAME = /\b[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+\b/g;

const hintFor = (step: "install" | "start", text: string) => {
  const known = CAUSES.find(([pattern]) => pattern.test(text));
  if (known) return known[1];
  const envLine = text
    .split("\n")
    .find((line) => ERROR_LINE.test(line) && !WARNING.test(line) && (ENV_WORDS.test(line) || UNSET.test(line)));
  if (envLine) {
    // An error code such as ERR_BAD_ENV is not the variable.
    const name = envLine.match(ENV_NAME)?.find((match) => !match.startsWith("ERR_"));
    return `The app needs ${name ? `the environment variable ${name}` : "an environment variable that isn't set"}. Add it under Environment variables, the key button above.`;
  }
  return step === "start"
    ? "The app never opened a port. Check that its start script runs a web server and keeps running."
    : null;
};

/**
 * A failed preview start in plain words, for both engines: which step failed and,
 * only for a cause we recognise, one hint. `hint: null` means we don't know why,
 * so show the error itself. `details` is the raw output, null when it adds nothing.
 */
export const startFailure = ({
  error,
  phase,
  log,
}: {
  error: string;
  /** The cloud sandbox's last boot phase; the in-browser preview reports none. */
  phase: BootPhase | null;
  /** The boot's terminal output. */
  log: string;
}): { title: string; hint: string | null; details: string | null } => {
  const timedOut = error === BOOT_OUT_OF_TIME || TIMED_OUT.test(error);
  const step = INSTALL_EXITED.test(error)
    ? "install"
    : error.startsWith(NO_PORT)
      ? "start"
      : timedOut && (phase === "install" || phase === "start")
        ? phase
        : null;

  let hint = timedOut ? OUT_OF_TIME : null;
  if (step && !timedOut) {
    const tail = log.slice(-16_384).replace(ANSI_PATTERN, "");
    // The install's output is not cut at its command line, which can arrive after it.
    // shortcut: with a multi-line secret `$ npm run dev` can also arrive late, so no
    // cause is found then; fix by ordering the route's redacted streams.
    const output = step === "start" ? tail.slice(tail.lastIndexOf("\n$ ") + 1) : tail;
    hint = hintFor(step, `${error}\n${output}`);
  }

  const lines = logTail(log, 30);
  const raw = lines.includes(error) ? lines : [error, lines].filter(Boolean).join("\n\n");
  // Without a hint the card already shows the error.
  const details = !hint && (raw === error || raw === `Error: ${error}`) ? null : raw;
  return { title: step ? TITLES[step] : "Preview failed to start", hint, details };
};
