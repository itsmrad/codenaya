/**
 * How a project is installed, started and built in its sandboxes, for when
 * Codenaya's own choice doesn't fit. Pure: Convex validates with it too.
 */

/** One command; far above any real one. */
export const MAX_SETUP_COMMAND_LENGTH = 500;
/** The preview's proxy listens here in every sandbox, so no app can. */
export const PREVIEW_PROXY_PORT = 4000;

/** An absent field means Codenaya picks. */
export interface SetupCommands {
  installCommand?: string;
  devCommand?: string;
  buildCommand?: string;
  port?: number;
}

export interface ProjectSetup extends SetupCommands {
  setBy?: "user" | "agent";
  /** When the project last started with exactly these commands. */
  workedAt?: number;
}

const COMMANDS = [
  ["installCommand", "install"],
  ["devCommand", "start"],
  ["buildCommand", "build"],
] as const;

/** The setup without its empty fields, or why it can't be used. */
export const cleanSetup = (input: SetupCommands): { setup: SetupCommands } | { error: string } => {
  const setup: SetupCommands = {};
  for (const [key, name] of COMMANDS) {
    const command = input[key]?.trim();
    if (!command) continue;
    if (command.length > MAX_SETUP_COMMAND_LENGTH) {
      return { error: `The ${name} command must be at most ${MAX_SETUP_COMMAND_LENGTH} characters` };
    }
    // Line breaks and other control characters.
    if (/\p{Cc}/u.test(command)) return { error: `The ${name} command must be one line` };
    setup[key] = command;
  }
  const { port } = input;
  if (port !== undefined) {
    if (!Number.isInteger(port) || port < 1 || port > 65_535) return { error: "The port must be a number from 1 to 65535" };
    if (port === PREVIEW_PROXY_PORT) return { error: `Port ${PREVIEW_PROXY_PORT} is used by the preview itself. Use another port` };
    setup.port = port;
  }
  return { setup };
};

/**
 * The setup to use. One without `setBy` was saved before commands became
 * automatic (#872) and has been ignored since, so it stays ignored.
 */
export const activeSetup = (settings: ProjectSetup | undefined) => (settings?.setBy ? settings : undefined);

/** The same for two setups that run the same commands, whoever saved them; "" for none. */
export const setupKey = (setup: SetupCommands | undefined) =>
  setup ? JSON.stringify([setup.installCommand, setup.devCommand, setup.buildCommand, setup.port]) : "";

/** Whether a boot installs: npm fails without a package.json, so only a saved command runs then. */
export const needsInstall = (setup: SetupCommands | undefined, paths: Iterable<string>) =>
  Boolean(setup?.installCommand) || [...paths].includes("package.json");
