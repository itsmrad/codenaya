import { readFileSync } from "node:fs";

import { HTTPError, TimeoutError } from "ky";
import { describe, expect, it } from "vitest";

import { SEND_TIMEOUT_MS, sendFailure } from "./send-failure";

const reply = (status: number, body?: object, headers?: Record<string, string>) =>
  new HTTPError(
    new Response(body ? JSON.stringify(body) : "<html>", { status, headers }),
    new Request("https://codenaya.test/api/messages"),
    {} as never,
  );

describe("sendFailure", () => {
  it("says how long a rate limit lasts", async () => {
    const failure = await sendFailure(reply(429, { error: "Too many requests." }, { "Retry-After": "42" }), 1_000);
    expect(failure).toMatchObject({ result: "blocked", retryAt: 43_000 });
    expect((await sendFailure(reply(429), 1_000)).retryAt).toBe(61_000);
  });

  it("keeps the server's own words when they name the fix", async () => {
    const error = "You're out of credits this month.";
    expect(await sendFailure(reply(402, { code: "insufficient_credits", error }))).toEqual({ result: "blocked", message: error });
  });

  it("marks a saved message whose run never started as failed, not blocked", async () => {
    expect(await sendFailure(reply(502, { code: "dispatch_failed", error: "Couldn't start." }))).toEqual({
      result: "failed",
      message: "Couldn't start.",
    });
  });

  it("sends a refused credential to Integrations", async () => {
    expect(await sendFailure(reply(422, { code: "credential_detected" }))).toMatchObject({ credential: true });
  });

  it("doesn't call a send without an answer failed", async () => {
    const request = new Request("https://codenaya.test/api/messages");
    for (const error of [new TimeoutError(request), new TypeError("Failed to fetch"), reply(504)]) {
      expect(await sendFailure(error)).toMatchObject({ result: "unknown", message: expect.stringMatching(/may already be sent/) });
    }
  });

  it("waits a little longer than the route may run", () => {
    // Next needs a literal there, and importing the route would pull in the whole server.
    const route = readFileSync("src/app/api/messages/route.ts", "utf8");
    const seconds = Number(/^export const maxDuration = (\d+);$/m.exec(route)?.[1]);
    expect(SEND_TIMEOUT_MS).toBe((seconds + 10) * 1000);
  });

  it.each([
    [400, { details: { message: ["Too big"] } }, /too long.*50,000/],
    [401, {}, /signed out/],
    [404, {}, /no longer exists/],
    [500, undefined, /^Message failed to send\. .*our side/],
  ])("explains a %i", async (status, body, words) => {
    const failure = await sendFailure(reply(status, body));
    expect(failure.result).toBe("blocked");
    expect(failure.message).toMatch(words);
  });

  it("treats only a saved-but-unstarted reply as a definite failure", async () => {
    expect((await sendFailure(reply(500))).result).not.toBe("failed");
    expect((await sendFailure(reply(503))).result).not.toBe("failed");
    expect((await sendFailure(reply(502, { code: "dispatch_failed", error: "Couldn't start." }))).result).toBe("failed");
  });
});
