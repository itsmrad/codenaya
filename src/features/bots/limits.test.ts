import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, test } from "vitest";

import {
  BOT_INSTRUCTIONS_MAX_LENGTH,
  BOT_NAME_MAX_LENGTH,
  BOT_TOOLS,
  SAVE_NOTES_TOOL,
  validateBot,
} from "./limits";

const bot = { name: "Tidy", instructions: "Tidy up", toolNames: ["readFiles"], creditsPerRun: 5, creditsPerDay: 20 };

describe("validateBot", () => {
  test.each([
    ["a full-length name", { name: "a".repeat(BOT_NAME_MAX_LENGTH) }],
    ["a known mark", { mark: "snail" }],
    ["no mark", { mark: undefined }],
    ["full-length instructions", { instructions: "a".repeat(BOT_INSTRUCTIONS_MAX_LENGTH) }],
    ["no tools", { toolNames: [] }],
    ["every known tool", { toolNames: [...BOT_TOOLS] }],
    ["the smallest credit caps", { creditsPerRun: 1, creditsPerDay: 1 }],
  ])("accepts %s", (_, change) => {
    expect(validateBot({ ...bot, ...change })).toBeNull();
  });

  test.each([
    ["an empty name", { name: "" }],
    ["a name one over", { name: "a".repeat(BOT_NAME_MAX_LENGTH + 1) }],
    ["an unknown mark", { mark: "broom" }],
    ["a glyph that isn't a bot mark", { mark: "failed" }],
    ["an empty mark", { mark: "" }],
    ["empty instructions", { instructions: "" }],
    ["instructions one over", { instructions: "a".repeat(BOT_INSTRUCTIONS_MAX_LENGTH + 1) }],
    ["a key in the instructions", { instructions: `Call the API with ghp_${"a".repeat(36)}` }],
    ["a password in a connection string", { instructions: "Read postgres://app:hunter2@db.example.com/app" }],
    ["a key in the name", { name: `ghp_${"a".repeat(36)}` }],
    ["an unknown tool", { toolNames: ["readFiles", "sendEmail"] }],
    ["a tool that delegates", { toolNames: ["delegateTasks"] }],
    ["a tool that reaches the web", { toolNames: ["scrapeUrls"] }],
    ["a zero cap", { creditsPerRun: 0 }],
    ["a negative cap", { creditsPerDay: -1 }],
    ["a fractional cap", { creditsPerRun: 0.5 }],
    ["an infinite cap", { creditsPerDay: Infinity }],
    ["a NaN cap", { creditsPerRun: NaN }],
    ["a run cap above the day cap", { creditsPerRun: 21 }],
  ])("refuses %s", (_, change) => {
    expect(validateBot({ ...bot, ...change })).toEqual(expect.any(String));
  });
});

test("every bot tool is a real agent tool", () => {
  const dir = join(process.cwd(), "src/features/conversations/inngest/tools");
  const source = readdirSync(dir)
    .filter((file) => file.endsWith(".ts") && !file.endsWith(".test.ts"))
    .map((file) => readFileSync(join(dir, file), "utf8"))
    .join("\n");
  // The bots feature has its own tool for notes.
  for (const name of BOT_TOOLS) if (name !== SAVE_NOTES_TOOL) expect(source).toContain(`name: "${name}"`);
});
