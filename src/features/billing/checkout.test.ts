import { afterEach, describe, expect, it, vi } from "vitest";

import { changeSubscription, checkoutErrorMessage, openPortal, startCheckout } from "./checkout";

describe("checkoutErrorMessage", () => {
  it("maps known codes before statuses", () => {
    expect(checkoutErrorMessage(409, "already_subscribed")).toBe("You're already on Pro.");
    expect(checkoutErrorMessage(403, "billing_on_hold")).toMatch(/on hold/);
    expect(checkoutErrorMessage(409, "on_hold")).toMatch(/on hold/);
    expect(checkoutErrorMessage(409, "top_up_cap")).toMatch(/limit/);
    expect(checkoutErrorMessage(409, "checkout_pending")).toMatch(/contact support/);
    // 502 alone reads "try again shortly"; an unconfirmed checkout asks the user to wait instead.
    expect(checkoutErrorMessage(502, "checkout_unknown")).toMatch(/wait a minute/);
  });

  it("falls back to the status, then to a generic message", () => {
    expect(checkoutErrorMessage(401)).toMatch(/Sign in/);
    expect(checkoutErrorMessage(429, "rate_limited")).toMatch(/Too many/);
    expect(checkoutErrorMessage(503)).toMatch(/temporarily unavailable/);
    expect(checkoutErrorMessage(500)).toBe("Couldn't start checkout. Try again.");
  });

  it("ignores codes that aren't its own, including prototype keys", () => {
    expect(checkoutErrorMessage(409, "constructor")).toBe("Couldn't start checkout. Try again.");
    expect(checkoutErrorMessage(409, 42)).toBe("Couldn't start checkout. Try again.");
  });
});

describe("billing requests", () => {
  const respond = (status: number, body: unknown) => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(Response.json(body, { status }));
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
  };
  afterEach(() => { vi.unstubAllGlobals(); });

  it("returns only an https URL for navigation", async () => {
    const fetchMock = respond(200, { url: "https://pay.test.invalid/s" });
    expect(await startCheckout("top_up")).toEqual({ url: "https://pay.test.invalid/s" });
    expect(fetchMock).toHaveBeenCalledWith("/api/billing/checkout", expect.objectContaining({ method: "POST", body: '{"sku":"top_up"}' }));
    respond(200, { url: "https://portal.test.invalid/s" });
    expect(await openPortal()).toEqual({ url: "https://portal.test.invalid/s" });
    for (const url of ["http://pay.test.invalid/s", "javascript:alert(1)", 5, undefined]) {
      respond(200, { url });
      expect(await startCheckout("top_up")).toEqual({ error: "Couldn't start checkout. Try again." });
      respond(200, { url });
      expect(await openPortal()).toEqual({ error: "Couldn't open the billing portal. Try again." });
    }
  });

  it("answers a failed or unreachable request with copy", async () => {
    respond(404, { error: "Not found" });
    expect(await startCheckout("pro_monthly")).toEqual({ error: "Billing isn't available right now." });
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline")));
    expect(await startCheckout("pro_monthly")).toEqual({ error: "Couldn't start checkout. Try again." });
    // The write may have reached the server, so this never says it failed.
    expect(await changeSubscription("cancel")).toMatch(/couldn't confirm/);
  });

  it("sends a change with no input, and has no error once it is confirmed or pending", async () => {
    for (const [status, body] of [[200, { status: "confirmed" }], [202, { status: "pending" }]] as const) {
      const fetchMock = respond(status, body);
      expect(await changeSubscription("uncancel")).toBeNull();
      expect(fetchMock).toHaveBeenCalledWith("/api/billing/uncancel", expect.objectContaining({ body: "{}" }));
    }
  });

  it.each([
    [409, "not_subscribed", /don't have a subscription/],
    [409, "on_hold", /on hold/],
    [409, "control_pending", /already being confirmed/],
    [409, "expired", /can't be continued/],
    [503, "unavailable", /temporarily unavailable/],
    [502, "provider_refused", /same as before/],
    [503, "portal_unavailable", /portal isn't available/],
    [403, "cross_origin", /blocked/],
    [401, undefined, /Sign in/],
    [429, undefined, /Too many/],
    [503, undefined, /temporarily unavailable/],
  ])("maps %s %s to its own copy", async (status, code, copy) => {
    respond(status, { code });
    expect(await changeSubscription("cancel")).toMatch(copy);
  });
});
