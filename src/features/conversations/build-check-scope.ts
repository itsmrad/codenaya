import { type AgentStep, BUILD_CHECK_UNFINISHED, FILE_WRITE_TOOLS } from "./agent-steps";

/** What a checkBuild run looked at and what it did not, in the user's words. */
export type BuildCheckScope = NonNullable<AgentStep["checks"]>;

/** Never part of the check, whatever it did. */
const NEVER_CHECKED = ["forms and clicks", "other pages"];

/** The scope of a check that got no further than the project's files. */
export const FILES_ONLY_SCOPE: BuildCheckScope = {
  checked: ["files and imports"],
  notChecked: ["packages install", "types", "production build", "whether the app opens", ...NEVER_CHECKED],
};

/** The scope of a check whose production build passed. `opened`: how far the first page got, null when it was not seen. */
export const builtScope = ({ installs, types, opened, linked = 0, hasEnvVars, tried }: {
  /** False for a project without packages. */
  installs: boolean;
  types: boolean;
  opened: "browser" | "answer" | null;
  /** How many pages linked from the first one were seen to work. */
  linked?: number;
  /** The project has variables, which the check never gets. */
  hasEnvVars: boolean;
  /** Steps the agent had tried in the app. */
  tried?: { worked: number; total: number };
}): BuildCheckScope => ({
  checked: [
    ...(installs ? ["packages install"] : []),
    ...(types ? ["types"] : []),
    "production build",
    ...(opened === "browser" ? ["first page opens"] : opened === "answer" ? ["first page responds"] : []),
    ...(linked > 0 ? [`${linked} linked ${linked === 1 ? "page opens" : "pages open"}`] : []),
    ...(tried ? [`${tried.worked} of ${tried.total} steps tried in the app worked`] : []),
  ],
  notChecked: [
    ...(installs ? [] : ["packages install"]),
    ...(types ? [] : ["types"]),
    ...(opened === null ? ["whether the app opens"] : opened === "answer" ? ["errors in the browser"] : []),
    ...(tried?.worked ? ["other forms and clicks", "other pages"] : NEVER_CHECKED),
    ...(hasEnvVars ? ["environment variables"] : []),
  ],
});

/** Lines 2 and 3 of a checkBuild result, so the agent reads the same scope the user is shown. */
export const scopeLines = ({ checked, notChecked }: BuildCheckScope) =>
  `Checked: ${checked.join(", ")}.\nNot checked: ${notChecked.join(", ")}.`;

/**
 * The scope a checkBuild result states, read only from its own second and third
 * line: what follows can hold the project's output. Undefined for a failed
 * check, whose error says it all, and for results from before the scope.
 */
export const buildCheckScope = (result: unknown): BuildCheckScope | undefined => {
  if (typeof result !== "string") return undefined;
  // How far it got is unknown, so nothing is claimed.
  if (result.startsWith(BUILD_CHECK_UNFINISHED)) {
    return { checked: [], notChecked: ["types", "production build", "whether the app opens", ...NEVER_CHECKED] };
  }
  const [, second = "", third = ""] = result.split("\n", 3);
  const checked = /^Checked: (.+)\.$/.exec(second)?.[1];
  const notChecked = /^Not checked: (.+)\.$/.exec(third)?.[1];
  return checked && notChecked ? { checked: checked.split(", "), notChecked: notChecked.split(", ") } : undefined;
};

/** The scope of a run's last check, unless files changed after it. */
export const lastCheckScope = (steps: AgentStep[]) => {
  const last = steps.findLastIndex((step) => step.tool === "checkBuild");
  return last === -1 || steps.slice(last + 1).some((step) => FILE_WRITE_TOOLS.has(step.tool ?? ""))
    ? undefined
    : steps[last].checks;
};
