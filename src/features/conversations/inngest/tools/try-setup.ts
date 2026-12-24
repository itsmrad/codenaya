import { z } from "zod";
import { createTool } from "@inngest/agent-kit";

import {
  DEFAULT_INSTALL_COMMAND,
  WORK_DIR,
  projectFileEntries,
} from "@/features/sandbox-preview/server/project-sandbox";
import {
  DEV_COMMAND_ENV,
  DEV_SERVER_ENVS,
  SHORT_CALL_MS,
  isPortOpen,
  runDevServer,
  stopDevServers,
} from "@/features/sandbox-preview/server/dev-server";
import { listCommands } from "@/features/sandbox-preview/server/provider/helpers";
import { getSandboxPool } from "@/features/sandbox-preview/server/provider/registry";
import { type RunResult, type Sandbox, SandboxTimeoutError } from "@/features/sandbox-preview/server/provider/types";
import { parsePortFromOutput, waitForServerPort } from "@/features/sandbox-preview/server/server-port";
import { writeProjectBinaries } from "@/features/sandbox-preview/server/write-binaries";
import { cleanSetup, needsInstall, type SetupCommands } from "@/features/sandbox-preview/utils/project-setup";
import { convex } from "@/lib/convex-client";
import { errorLabel, getAppError } from "@/lib/convex-error";

import { api } from "../../../../../convex/_generated/api";
import type { Id } from "../../../../../convex/_generated/dataModel";
import { MAX_SETUP_TRIES, SETUP_SET_BY_USER_NOTE, SETUP_TRIES_SPENT, TRY_SETUP_DESCRIPTION } from "../constants";
import {
  CREATE_TIMEOUT_MS,
  OutOfTime,
  SANDBOX_TIMEOUT_MS,
  STEP_BUDGET_MS,
  failureOutput,
  projectFramework,
  readCheckInput,
  run,
  within,
} from "./check-build";

interface TrySetupToolOptions {
  projectId: Id<"projects">;
  internalKey: string;
}

/** How long the app has to open its port, as in the preview. */
const PORT_WAIT_MS = 60_000;
/** A server that logs in a loop stops being collected here. */
const MAX_COLLECTED = 200_000;
/** What one result may cost the model to read. */
const MAX_RESULT_LENGTH = 8_000;

const paramsSchema = z.object({
  install: z.string(),
  start: z.string(),
  build: z.string().nullish(),
  port: z.number().nullish(),
});

type Input = Awaited<ReturnType<typeof readCheckInput>>;
type Trial = { port: number } | { error: string };

/** Installs, starts and (when given) builds the project in `sandbox`, as the preview would. */
const tryIn = async (
  sandbox: Sandbox, setup: SetupCommands & { devCommand: string }, { files, paths, secrets }: Input, deadline: number,
  { projectId, internalKey }: TrySetupToolOptions,
): Promise<Trial> => {
  const failed = (what: string, result: RunResult): Trial => ({
    error: `${what}\n${failureOutput(result, WORK_DIR, secrets, projectFramework(files, paths) ?? "vite")}`,
  });

  await sandbox.writeFiles(projectFileEntries(files), { requestTimeoutMs: within(deadline, STEP_BUDGET_MS) });
  await writeProjectBinaries(sandbox, projectId, internalKey).catch((error) => {
    console.warn("[try-setup] could not read binary project files", errorLabel(error));
  });

  if (needsInstall(setup, paths)) {
    const install = await run(sandbox, setup.installCommand ?? DEFAULT_INSTALL_COMMAND, within(deadline, STEP_BUDGET_MS), WORK_DIR);
    if (install.exitCode !== 0) return failed(`The install command failed with exit code ${install.exitCode}:`, install);
  }

  const output = { exitCode: 0, stdout: "", stderr: "" };
  let detectedPort: number | null = null;
  const collect = (stream: "stdout" | "stderr") => (data: string) => {
    // Whole chunks only: a value cut in two would not be redacted.
    if (output[stream].length < MAX_COLLECTED) output[stream] += data;
    detectedPort ??= parsePortFromOutput(data);
  };
  await runDevServer(sandbox, {
    command: setup.devCommand,
    cwd: WORK_DIR,
    envs: { ...DEV_SERVER_ENVS, [DEV_COMMAND_ENV]: setup.devCommand },
  }, { onStdout: collect("stdout"), onStderr: collect("stderr") });
  const port = await waitForServerPort(sandbox, () => detectedPort, within(deadline, PORT_WAIT_MS), setup.port);
  // Without a port of its own the wait can end on one that was only printed.
  if (!port || !(await isPortOpen(sandbox, port))) {
    return failed(`The app did not open ${setup.port ? `port ${setup.port}` : "a port"} after the start command. Its output:`, output);
  }

  if (setup.buildCommand) {
    // A dev server and a build of the same app can write to one directory. Best effort: the build tells.
    await listCommands(sandbox, { requestTimeoutMs: SHORT_CALL_MS })
      .then((commands) => stopDevServers(sandbox, commands, WORK_DIR))
      .catch(() => {});
    const build = await run(sandbox, setup.buildCommand, within(deadline, STEP_BUDGET_MS), WORK_DIR);
    if (build.exitCode !== 0) return failed(`The app starts, but the build command failed with exit code ${build.exitCode}:`, build);
  }
  return { port };
};

/** Tries the setup in a new sandbox, which is always killed. No variable of the project goes in. */
const trySetup = async (setup: SetupCommands & { devCommand: string }, options: TrySetupToolOptions): Promise<Trial> => {
  const deadline = Date.now() + STEP_BUDGET_MS;
  const pool = getSandboxPool();
  if (!pool) return { error: "No sandbox is configured, so the setup could not be tried." };
  const input = await readCheckInput(options.projectId, options.internalKey);
  let sandbox: Sandbox | undefined;
  try {
    sandbox = await pool.create({
      timeoutMs: SANDBOX_TIMEOUT_MS,
      metadata: { projectId: options.projectId, purpose: "try-setup" },
      requestTimeoutMs: within(deadline, CREATE_TIMEOUT_MS),
    });
    return await tryIn(sandbox, setup, input, deadline, options);
  } catch (error) {
    // The class only: a provider's text can hold the command.
    console.error("[try-setup] unfinished", errorLabel(error));
    return {
      error: error instanceof OutOfTime || error instanceof SandboxTimeoutError
        ? `The commands did not finish within ${STEP_BUDGET_MS / 60_000} minutes.`
        : "The sandbox failed, which is not an error in the project.",
    };
  } finally {
    await sandbox?.kill().catch(() => {}); // Best effort: the provider reaps it after SANDBOX_TIMEOUT_MS.
  }
};

export const createTrySetupTool = (options: TrySetupToolOptions) => {
  // Per run: a replay runs every call again, with its recorded result, so it counts the same.
  let tries = 0;
  return createTool({
    name: "trySetup",
    description: TRY_SETUP_DESCRIPTION,
    parameters: z.object({
      install: z.string().describe('Installs the dependencies, e.g. "pnpm install". "" for npm install, or when there is nothing to install'),
      start: z.string().describe('Starts the web app and keeps running, e.g. "pnpm --filter web dev"'),
      build: z.string().optional().describe("Builds the app for production; leave out when it has no build"),
      port: z.number().int().optional().describe("The port the app listens on; leave out when the start command prints it"),
    }),
    handler: async (params, { step: toolStep }) => {
      const parsed = paramsSchema.safeParse(params);
      if (!parsed.success) return `Error: ${parsed.error.issues[0].message}`;
      const { install, start, build, port } = parsed.data;
      const cleaned = cleanSetup({
        installCommand: install, devCommand: start, buildCommand: build ?? undefined, port: port ?? undefined,
      });
      if ("error" in cleaned) return `Error: ${cleaned.error}.`;
      const { devCommand } = cleaned.setup;
      if (!devCommand) return "Error: The start command is missing.";
      if (tries >= MAX_SETUP_TRIES) return SETUP_TRIES_SPENT;
      tries += 1;
      const triesLeft = MAX_SETUP_TRIES - tries;

      return await toolStep?.run("try-setup", async () => {
        const setup = { ...cleaned.setup, devCommand };
        const trial = await trySetup(setup, options);
        if ("error" in trial) {
          return (
            "Error: Nothing was saved. The project's environment variables are not set in this trial. " +
            `Tries left in this run: ${triesLeft}.\n${trial.error}`
          ).slice(0, MAX_RESULT_LENGTH);
        }
        try {
          const saved = await convex.mutation(api.projectSetup.saveTested, {
            internalKey: options.internalKey, projectId: options.projectId, setup,
          });
          return `The project installs and starts with these commands: port ${trial.port} answered. ` +
            (saved === "saved" ? "They are saved, and the preview starts again with them." : SETUP_SET_BY_USER_NOTE);
        } catch (error) {
          const refused = getAppError(error);
          if (!refused) throw error;
          return `Error: The commands work, but were not saved: ${refused.message}.`;
        }
      });
    },
  });
};
