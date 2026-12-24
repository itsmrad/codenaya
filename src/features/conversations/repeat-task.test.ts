import { expect, it } from "vitest";

import { MAX_PROMPT_LENGTH } from "@/lib/prompt-limit";

import { MAX_CORRECTION_CHARS, repeatTaskMessage } from "./repeat-task";

const task = { title: "Menu page", ownedPaths: ["src/pages/menu.tsx", "src/components/menu"], brief: "Build the menu with prices." };

it("asks for the correction, in the part's files only", () => {
  const message = repeatTaskMessage(task, "  Prices in euros.  ");
  expect(message).toContain("one part of this app: Menu page");
  expect(message).toContain("What should change:\nPrices in euros.\n");
  expect(message).toContain("- src/pages/menu.tsx\n- src/components/menu");
  expect(message).toContain("the change wins):\nBuild the menu with prices.");
  expect(message).toMatch(/Change only these files, unless the app stops building/);
});

it("repeats the part when nothing is typed", () => {
  const message = repeatTaskMessage(task, " \n");
  expect(message).toContain("Do this part again from its original task");
  expect(message).not.toContain("What should change");
  expect(message).toContain("Its original task:\nBuild the menu with prices.");
});

it("stays under the message limit, and keeps the scope line, whatever the plan held", () => {
  const long = "x".repeat(MAX_PROMPT_LENGTH);
  const message = repeatTaskMessage({ title: long, ownedPaths: Array(500).fill("src/" + "y".repeat(500)), brief: long }, long);
  expect(message.length).toBeLessThan(MAX_PROMPT_LENGTH);
  expect(message).toContain("x".repeat(MAX_CORRECTION_CHARS));
  expect(message).toMatch(/Leave the rest of the app as it is\.$/);
});
