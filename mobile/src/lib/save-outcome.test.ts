import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { leaveQuestion, saveOutcome } from "./save-outcome";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

describe("saveOutcome", () => {
  it("tells a saved file from a refused one, and leaves no timer behind", async () => {
    expect(await saveOutcome(Promise.resolve(true), 3000)).toBe("saved");
    expect(await saveOutcome(Promise.resolve(false), 3000)).toBe("rejected");
    expect(vi.getTimerCount()).toBe(0);
  });

  it("is waiting when no answer comes in time, as when the phone is offline", async () => {
    const outcome = saveOutcome(new Promise(() => {}), 3000);
    let settled = false;
    void outcome.then(() => (settled = true));
    await vi.advanceTimersByTimeAsync(2999);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(await outcome).toBe("waiting");
  });
});

describe("leaveQuestion", () => {
  it("asks nothing once the file is saved", () => {
    expect(leaveQuestion("saved", "app.tsx")).toBeUndefined();
  });

  it("warns of a loss only when the save was refused", () => {
    expect(leaveQuestion("rejected", "app.tsx")).toMatchObject({ title: "Couldn't save app.tsx", destructive: true });
    expect(leaveQuestion("waiting", "app.tsx")).toMatchObject({ title: "Still saving app.tsx", destructive: false });
  });
});
