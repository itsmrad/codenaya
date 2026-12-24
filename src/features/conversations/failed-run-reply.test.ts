import { expect, it } from "vitest";

import { AGENT_FAILURE_MESSAGE, KEY_FAILURE_SUFFIX, isFailedRunReply, refusedRunReply } from "./failed-run-reply";

it("marks any refusal as a failed run, once", () => {
  expect(refusedRunReply("Project not found")).toBe("Project not found. The run ended before it finished.");
  expect(refusedRunReply("This run was stopped.")).toBe("This run was stopped. The run ended before it finished.");
  for (const known of [AGENT_FAILURE_MESSAGE, `Bad key. ${KEY_FAILURE_SUFFIX}`, refusedRunReply("No.")]) {
    expect(refusedRunReply(known)).toBe(known);
  }
  expect(isFailedRunReply(refusedRunReply("Project not found"))).toBe(true);
  expect(isFailedRunReply("Project not found")).toBe(false);
});
