import { describe, expect, it } from "vitest";

import { MAX_SETUP_COMMAND_LENGTH, activeSetup, cleanSetup, needsInstall, setupKey } from "./project-setup";

describe("cleanSetup", () => {
  it("trims commands and drops empty fields", () => {
    expect(cleanSetup({ installCommand: " pnpm install ", devCommand: "", buildCommand: "  ", port: 5000 }))
      .toEqual({ setup: { installCommand: "pnpm install", port: 5000 } });
  });

  it.each([
    [{ installCommand: "npm i\nrm -rf /" }, "one line"],
    [{ devCommand: "npm start\u0000" }, "one line"],
    [{ buildCommand: "x".repeat(MAX_SETUP_COMMAND_LENGTH + 1) }, "at most 500"],
    [{ port: 0 }, "1 to 65535"],
    [{ port: 65_536 }, "1 to 65535"],
    [{ port: 80.5 }, "1 to 65535"],
    [{ port: Number("abc") }, "1 to 65535"],
    [{ port: 4000 }, "Port 4000"],
  ])("refuses %j", (input, message) => {
    expect(cleanSetup(input)).toEqual({ error: expect.stringContaining(message) });
  });
});

it("ignores overrides saved before commands became automatic", () => {
  expect(activeSetup({ devCommand: "npm run old" })).toBeUndefined();
  expect(activeSetup({ devCommand: "npm run new", setBy: "user" })).toMatchObject({ devCommand: "npm run new" });
});

it("tells setups apart by what they run only", () => {
  expect(setupKey(activeSetup({ devCommand: "a", setBy: "agent", workedAt: 1 }))).toBe(setupKey({ devCommand: "a" }));
  expect(setupKey({ devCommand: "a" })).not.toBe(setupKey({ installCommand: "a" }));
  expect(setupKey(undefined)).toBe("");
});

it("installs with a package.json or a saved command", () => {
  expect(needsInstall(undefined, ["package.json"])).toBe(true);
  expect(needsInstall({ devCommand: "python3 app.py" }, ["app.py"])).toBe(false);
  expect(needsInstall({ installCommand: "pip install flask" }, ["app.py"])).toBe(true);
});
