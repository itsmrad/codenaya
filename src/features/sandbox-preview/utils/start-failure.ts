import type { BootPhase } from "./boot-phase";
import { BOOT_OUT_OF_TIME } from "./boot-stream-end";
import { ANSI_PATTERN } from "./last-log-line";

const TITLES = {
  install: "Couldn't install the app's packages",
  start: "Couldn't start the app",
};

// A hint never repeats the output, which can hold secrets; only an env variable's name.
const OUT_OF_TIME = "It ran out of time. Retry to try again.";
// The sandbox SDK's and our own wordings; read from the failure, never the app's output.
const TIMED_OUT = /deadline_exceeded|exceeding 'timeoutMs'|timed out|aborted due to timeout/i;

const CAUSES: [RegExp, string][] = [
  [
    /heap out of memory|\bENOMEM\b|ERR_WORKER_OUT_OF_MEMORY|\bexit (?:code|status) 137\b|^Killed\s*$/m,
    "It most likely ran out of memory. Ask the agent to make the app lighter, such as by removing large packages.",
  ],
  [
    /npm (?:ERR!|error) code EBADENGINE\b|needs Node \d|Vite requires Node\.js|For Next\.js, Node\.js version|crypto\.hash is not a function/,
    "The app needs a different Node version from the one this preview has. Ask the agent to use package versions that support it.",
  ],
  [
    /npm (?:ERR!|error) code ERESOLVE\b/,
    "Two packages need versions that don't fit together. Ask the agent to fix the versions in package.json.",
  ],
  [
    /npm (?:ERR!|error) code (?:E404|ETARGET)\b|Cannot find (?:package|module) '(?![./])|(?:sh|bash): (?:line )?\d+: [^\n:]+: (?:command )?not found|command not found:/,
    "A package or command the app needs wasn't found. Check that package.json lists it with the right name and version.",
  ],
  [
    /npm (?:ERR!|error) missing script:/i,
    'package.json has no script to start the app, usually "dev". Ask the agent to add it.',
  ],
];

const ENV_LINE =
  /^.*(?:\benv(?:ironment)? var(?:iable)?s?\b.*\b(?:not (?:set|found|defined|provided)|missing|required|undefined)\b|\b(?:missing|required|undefined)\b.*\benv(?:ironment)? var(?:iable)?s?\b).*$/im;
// Upper case with an underscore, so a value beside the name is unlikely to pass for one.
const ENV_NAME = /\b[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+\b/;

const hintFor = (error: string, output: string) => {
  if (error === BOOT_OUT_OF_TIME || TIMED_OUT.test(error)) return OUT_OF_TIME;
  const text = `${error}\n${output}`;
  const known = CAUSES.find(([pattern]) => pattern.test(text));
  if (known) return known[1];
  const envLine = ENV_LINE.exec(text)?.[0];
  if (envLine) {
    const name = ENV_NAME.exec(envLine)?.[0];
    return `The app needs ${name ? `the environment variable ${name}` : "an environment variable that isn't set"}. Add it under Environment variables, the key button above.`;
  }
  return error.startsWith("Could not detect dev server port")
    ? "The app never opened a port. Check that its start script runs a web server and keeps running."
    : null;
};

/**
 * A failed preview start in plain words, for both engines: which step failed and,
 * only for a cause we recognise, one hint. `hint: null` means we don't know why.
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
}): { title: string; hint: string | null } => {
  const step =
    phase === "install" || phase === "start"
      ? phase
      : phase === null && / failed with (?:exit )?code -?\d+$/.test(error)
        ? "install"
        : null;
  // Only the failed step's own command: an earlier one's warnings didn't stop it.
  const tail = step ? log.slice(-16_384).replace(ANSI_PATTERN, "") : "";
  const output = tail.slice(tail.lastIndexOf("\n$ ") + 1);
  return { title: step ? TITLES[step] : "Preview failed to start", hint: hintFor(error, output) };
};
