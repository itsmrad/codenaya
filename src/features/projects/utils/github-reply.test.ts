import { describe, expect, it } from "vitest";

import { githubReplyMessage } from "./github-reply";

const fallback = "Unable to send the pull request";

describe("githubReplyMessage", () => {
  it("says when to try again on 429 with Retry-After", () => {
    expect(
      githubReplyMessage({
        status: 429,
        body: { ok: false, error: "Too many requests. Try again in 12 second(s)." },
        retryAfter: "12",
        fallback,
      })
    ).toBe("Too many requests. Try again in 12 seconds.");
  });

  it("uses the 429 body when Retry-After is missing", () => {
    expect(
      githubReplyMessage({
        status: 429,
        body: { ok: false, error: "Too many requests. Try again in 9 second(s)." },
        retryAfter: null,
        fallback,
      })
    ).toBe("Too many requests. Try again in 9 second(s).");
  });

  it("asks to wait a minute on 429 with neither Retry-After nor a JSON body", () => {
    expect(
      githubReplyMessage({
        status: 429,
        body: null,
        retryAfter: null,
        fallback,
      })
    ).toBe("Too many requests. Try again in a minute.");
  });

  it("shows the 409 refusal text", () => {
    expect(
      githubReplyMessage({
        status: 409,
        body: { error: "Nothing to send: main already has these files." },
        retryAfter: null,
        fallback,
      })
    ).toBe("Nothing to send: main already has these files.");
  });

  it("shows the 502 GitHub unreachable text", () => {
    expect(
      githubReplyMessage({
        status: 502,
        body: { error: "GitHub couldn't be reached. Try again in a few minutes." },
        retryAfter: null,
        fallback,
      })
    ).toBe("GitHub couldn't be reached. Try again in a few minutes.");
  });

  it("uses the fallback when the body is not JSON", () => {
    expect(
      githubReplyMessage({
        status: 502,
        body: null,
        retryAfter: null,
        fallback: "Unable to prepare the pull request",
      })
    ).toBe("Unable to prepare the pull request");
  });
});
