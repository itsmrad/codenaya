import { expect, test } from "vitest";

import { validateBot } from "./limits";
import { validateSchedule } from "./schedule";
import { BOT_TEMPLATES } from "./templates";

test("every ready-made bot can be saved as it is, once the owner gives it credit limits", () => {
  for (const { name, instructions, toolNames, schedule } of BOT_TEMPLATES) {
    expect(validateBot({ name, instructions, toolNames, creditsPerRun: 1, creditsPerDay: 1 })).toBeNull();
    expect(validateSchedule({ ...schedule, timeZone: "UTC" })).toBeNull();
    // Only a bot that may change files gets checkBuild, which all of them are told to run or may need.
    expect(toolNames).toContain("editFile");
    expect(toolNames).not.toContain("deleteFiles");
  }
});
