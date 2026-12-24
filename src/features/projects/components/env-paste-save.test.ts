import { describe, expect, it } from "vitest";

import {
  pasteSaveProgressMessage,
  retryAfterSeconds,
  waitForRetry,
} from "./env-paste-save";

describe("retryAfterSeconds", () => {
  it("reads Retry-After and falls back to one minute", () => {
    expect(retryAfterSeconds("40")).toBe(40);
    expect(retryAfterSeconds(null)).toBe(60);
    expect(retryAfterSeconds("nope")).toBe(60);
  });
});

describe("pasteSaveProgressMessage", () => {
  it("names how many keys are saved and how long the wait is", () => {
    expect(pasteSaveProgressMessage(30, 45, 40)).toBe(
      "Saved 30 of 45. Going on in 40 seconds.",
    );
  });
});

describe("waitForRetry", () => {
  it("finishes the wait when nothing aborts it", async () => {
    const slept: number[] = [];
    await expect(waitForRetry(400, () => false, async (ms) => {
      slept.push(ms);
    })).resolves.toBe(true);
    expect(slept).toEqual([200, 200]);
  });

  it("stops when the dialog closes during the wait", async () => {
    let aborted = false;
    await expect(waitForRetry(1000, () => aborted, async () => {
      aborted = true;
    })).resolves.toBe(false);
  });
});
