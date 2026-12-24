import { describe, expect, it } from "vitest";

import { MAYBE_SENT, sendOutcome } from "./send-outcome";

describe("sendOutcome", () => {
  it("is saved without an error when the server took it", () => {
    expect(sendOutcome({ ok: true, status: 200, data: {} })).toEqual({ saved: true });
  });

  it("is saved, with an error, when only the agent could not start", () => {
    expect(sendOutcome({ ok: false, status: 502, data: { code: "dispatch_failed", error: "Try again" } })).toEqual({
      saved: true,
      error: "Try again",
    });
  });

  it("may be sent when no answer came back", () => {
    expect(sendOutcome(undefined)).toEqual({ saved: false, error: MAYBE_SENT });
    expect(sendOutcome({ ok: false, status: 504, data: {} })).toEqual({ saved: false, error: MAYBE_SENT });
  });

  it("is not saved when the server refused it", () => {
    expect(sendOutcome({ ok: false, status: 409, data: { code: "bot_conversation", error: "No" } })).toEqual({ saved: false, error: "No" });
    expect(sendOutcome({ ok: false, status: 502, data: {} })).toEqual({ saved: false, error: "Message failed to send" });
  });
});
