import { describe, expect, it } from "vitest";

import { ALERT_KINDS, alertPayload, isAuthSecret, isPrivateKey, isPublicKey, isPushEndpoint } from "./rules";

describe("isPushEndpoint", () => {
  it.each([
    "https://fcm.googleapis.com/fcm/send/abc:APA91b",
    "https://updates.push.services.mozilla.com/wpush/v2/abc",
    "https://web.push.apple.com/QGuQyavXutnMH",
    "https://wns2-par02p.notify.windows.com/w/?token=BQYAAAB",
  ])("takes %s", (endpoint) => expect(isPushEndpoint(endpoint)).toBe(true));

  it.each([
    "http://fcm.googleapis.com/fcm/send/abc",
    "https://fcm.googleapis.com:8443/fcm/send/abc",
    "https://user:pass@fcm.googleapis.com/fcm/send/abc",
    "https://fcm.googleapis.com@evil.example/abc",
    "https://fcm.googleapis.com.evil.example/abc",
    "https://evil.example/fcm.googleapis.com",
    "https://evilpush.apple.com/abc",
    "https://storage.googleapis.com/abc",
    "https://127.0.0.1/abc",
    "https://[::1]/abc",
    "https://fcm.googleapis.com\\@evil.example/abc",
    "https://fcm.googleapis.com/a b",
    "https://fcm.googleapis.com/a\n",
    `https://fcm.googleapis.com/${"a".repeat(2048)}`,
    "",
  ])("refuses %s", (endpoint) => expect(isPushEndpoint(endpoint)).toBe(false));
});

it("checks the length and form of keys", () => {
  const publicKey = "BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8";
  expect(isPublicKey(publicKey)).toBe(true);
  expect(isPublicKey(`${publicKey}=`)).toBe(false);
  expect(isPublicKey(`C${publicKey.slice(1)}`)).toBe(false);
  expect(isPrivateKey("yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw")).toBe(true);
  expect(isPrivateKey(publicKey)).toBe(false);
  expect(isAuthSecret("BTBZMqHH6r4Tts7J_aSIgg")).toBe(true);
  expect(isAuthSecret("short")).toBe(false);
});

it("says what happened and where, and nothing of the project", () => {
  for (const kind of ALERT_KINDS) {
    expect(alertPayload(kind, "p1")).toEqual({
      title: expect.any(String),
      body: expect.any(String),
      path: "/projects/p1",
      tag: `codenaya-${kind}-p1`,
    });
  }
});
