import { describe, expect, it } from "vitest";

import { BOOT_OUT_OF_TIME } from "./boot-stream-end";
import { nodeIncompatibility } from "./node-compat";
import { startFailure } from "./start-failure";

const INSTALL = "npm install failed with exit code 1";
const NO_PORT = "Could not detect dev server port. Check the terminal output above for errors.";

const install = (output: string, error = INSTALL) =>
  startFailure({ error, phase: "install", log: `$ npm install\n${output}\n` });
const start = (output: string, error = NO_PORT) =>
  startFailure({ error, phase: "start", log: `$ npm run dev\n${output}\n` });

describe("startFailure", () => {
  it("names the failed step, in both engines", () => {
    expect(install("").title).toBe("Couldn't install the app's packages");
    expect(start("").title).toBe("Couldn't start the app");
    // The in-browser preview reports no phase, and its exit code reads differently.
    expect(
      startFailure({ error: "npm install failed with code -2", phase: null, log: "" }).title,
    ).toBe("Couldn't install the app's packages");
    expect(startFailure({ error: "boot failed", phase: null, log: "" }).title).toBe(
      "Preview failed to start",
    );
  });

  it.each([
    [install("npm error code E404"), "wasn't found"],
    [install("npm ERR! code ETARGET"), "wasn't found"],
    [start("sh: 1: vite: not found"), "wasn't found"],
    [start("Error [ERR_MODULE_NOT_FOUND]: Cannot find package 'express'"), "wasn't found"],
    [install("npm error code \x1b[31mERESOLVE\x1b[0m"), "don't fit together"],
    [install("npm error code EBADENGINE"), "Node version"],
    [start("You are using Node.js 18.1.0. Vite requires Node.js version 20.19+."), "Node version"],
    [start('npm error Missing script: "dev"'), "no script to start"],
    [start(""), "never opened a port"],
    [start("FATAL ERROR: Reached heap limit - JavaScript heap out of memory"), "out of memory"],
    [install("", "npm install failed with exit code 137"), "out of memory"],
    [start("error: Environment variable not found: DATABASE_URL."), "variable DATABASE_URL."],
    [start("Missing required environment variables"), "variable that isn't set"],
    [install("", "[deadline_exceeded] the operation timed out"), "out of time"],
    [start("", BOOT_OUT_OF_TIME), "out of time"],
  ])("gives a hint for a common cause (%#)", ({ hint }, words) => {
    expect(hint).toContain(words);
  });

  it("recognises the sandbox's own Node check, which runs before either step", () => {
    const error = nodeIncompatibility("v18.0.0", '{"devDependencies":{"vite":"^8"}}')!;
    expect(startFailure({ error, phase: "create", log: "" })).toEqual({
      title: "Preview failed to start",
      hint: expect.stringContaining("Node version"),
    });
  });

  it("invents no cause for an unknown failure", () => {
    expect(install("something odd happened").hint).toBeNull();
    // A warning is not why it failed, and neither is a relative path.
    expect(install("npm warn EBADENGINE Unsupported engine\nnpm warn ERESOLVE").hint).toBeNull();
    expect(install("Cannot find module './local'").hint).toBeNull();
  });

  it("reads only the failed step's output", () => {
    const log = "$ npm install\nMissing environment variable: API_KEY\n$ npm run dev\nboom\n";
    expect(startFailure({ error: "Sandbox not reachable", phase: "start", log }).hint).toBeNull();
    // After boot the log is the running app's, not the failure's.
    expect(startFailure({ error: "Sync failed", phase: "ready", log }).hint).toBeNull();
  });

  it("never repeats a value from the output", () => {
    const secret = "sk_live_synthetic_0123456789";
    for (const result of [
      start(`Missing environment variable: STRIPE_KEY (got ${secret})`),
      start(`Cannot find package '${secret}'`),
      install(`npm error code E404 ${secret}`),
    ]) {
      expect(result.hint).not.toContain(secret);
    }
  });
});
