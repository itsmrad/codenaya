import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createDodoPortal, DODO_PORTAL_HOSTS } from "./dodo-subscription";
import { DODO_READ_TIMEOUT_MS, MAX_PROVIDER_BODY_BYTES } from "./dodo-reads";
import type { DodoManagementConfig } from "./dodo-config";
const config: DodoManagementConfig = { environment: "test_mode", apiKey: "dummy-canary",
  businessId: "bus_dummy", proProductId: "pro_dummy" };
const link = "https://portal.test.invalid/session/dummy-canary";
const owner = { customer_id: "cus_alice", business_id: "bus_dummy" };
const SHIPPED = { ...DODO_PORTAL_HOSTS };
/** Answers the ownership read with `customer`, then the session create with `session`. */
const provider = (session: () => Promise<Response>, customer: object = owner) =>
  vi.fn<typeof fetch>().mockImplementation((_url, init) => init?.method === "GET" ? Promise.resolve(Response.json(customer)) : session());
beforeEach(() => {
  DODO_PORTAL_HOSTS.test_mode = [];
  DODO_PORTAL_HOSTS.live_mode = [];
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  expect(console.log).not.toHaveBeenCalled();
  expect(console.warn).not.toHaveBeenCalled();
  expect(console.error).not.toHaveBeenCalled();
  vi.restoreAllMocks(); vi.useRealTimers();
});
it("ships exactly one documented host per mode", () => {
  expect(SHIPPED).toEqual({ test_mode: ["test.customer.dodopayments.com"], live_mode: ["customer.dodopayments.com"] });
});
it.each([
  ["test_mode", "test.customer.dodopayments.com"], ["live_mode", "customer.dodopayments.com"],
] as const)("in %s accepts %s, over HTTPS only", async (environment, host) => {
  Object.assign(DODO_PORTAL_HOSTS, SHIPPED);
  const open = (url: string) =>
    createDodoPortal({ ...config, environment }, "cus_alice", provider(async () => Response.json({ link: url })));
  const url = `https://${host}/session/dummy-canary`;
  expect(await open(url)).toEqual({ url });
  expect(await open(url.replace("https:", "http:"))).toBeNull();
});
it.each([
  ["test_mode", "customer.dodopayments.com"],
  ["test_mode", "test.customer.dodopayments.com.evil.invalid"],
  ["test_mode", "evil.test.customer.dodopayments.com"],
  ["test_mode", "eviltest.customer.dodopayments.com"],
  ["live_mode", "test.customer.dodopayments.com"],
  ["live_mode", "customer.dodopayments.com.evil.invalid"],
  ["live_mode", "evil.customer.dodopayments.com"],
  ["live_mode", "evilcustomer.dodopayments.com"],
  ["live_mode", "customer-dodopayments.com"],
  ["live_mode", "customer.dodopayments.com."],
] as const)("in %s refuses the other mode's host and lookalikes: %s", async (environment, host) => {
  Object.assign(DODO_PORTAL_HOSTS, SHIPPED);
  const url = `https://${host}/session/dummy-canary`;
  expect(await createDodoPortal({ ...config, environment }, "cus_alice",
    provider(async () => Response.json({ link: url })))).toBeNull();
  expect(vi.mocked(console.error).mock.calls).toEqual([["[billingPortal] portal host not approved", host]]);
  vi.mocked(console.error).mockClear();
});
it.each(["test_mode", "live_mode"] as const)("posts owned customer with explicit email disabled in %s", async environment => {
  // Synthetic hosts only. Real session hosts and merchant actions are unverified.
  DODO_PORTAL_HOSTS[environment] = ["portal.test.invalid"];
  const fetchImpl = provider(async () => Response.json({ link }));
  expect(await createDodoPortal({ ...config, environment }, "cus_alice", fetchImpl)).toEqual({ url: link });
  const customerUrl = `https://${environment === "test_mode" ? "test" : "live"}.dodopayments.com/customers/cus_alice`;
  const options = { redirect: "manual", signal: expect.any(AbortSignal),
    headers: { Authorization: "Bearer dummy-canary", Accept: "application/json" } };
  expect(fetchImpl.mock.calls).toEqual([
    [customerUrl, { method: "GET", ...options }],
    [`${customerUrl}/customer-portal/session?send_email=false`, { method: "POST", ...options }],
  ]);
});
it.each([
  { ...owner, business_id: "bus_other" }, { ...owner, customer_id: "cus_bob" }, { customer_id: "cus_alice" }, {},
])("creates no session for a customer outside the configured business: %j", async customer => {
  DODO_PORTAL_HOSTS.test_mode = ["portal.test.invalid"];
  const fetchImpl = provider(async () => Response.json({ link }), customer);
  expect(await createDodoPortal(config, "cus_alice", fetchImpl)).toBeNull();
  expect(fetchImpl).toHaveBeenCalledTimes(1);
});
it("creates no session when the customer read fails", async () => {
  DODO_PORTAL_HOSTS.test_mode = ["portal.test.invalid"];
  const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 503 }));
  expect(await createDodoPortal(config, "cus_alice", fetchImpl)).toBeNull();
  expect(fetchImpl).toHaveBeenCalledTimes(1);
});
it.each([
  "http://portal.test.invalid/s", "https://portal.test.invalid:444/s", "https://user:pass@portal.test.invalid/s",
  "http://evil.invalid/s", "https://user:pass@evil.invalid/s", "/session", "garbage", "javascript:alert(1)", ` ${link}`,
])("withholds unsafe link %s", async url => {
  DODO_PORTAL_HOSTS.test_mode = ["portal.test.invalid"];
  expect(await createDodoPortal(config, "cus_alice", provider(async () => Response.json({ link: url })))).toBeNull();
});
it.each(["portal.test.invalid.evil.invalid", "evil.invalid", "portal.test.invalid."])(
  "withholds a link on the unlisted host %s, logging the hostname alone", async host => {
    DODO_PORTAL_HOSTS.test_mode = ["portal.test.invalid"];
    const url = `https://${host}/session/dummy-canary?token=dummy-canary`;
    expect(await createDodoPortal(config, "cus_alice", provider(async () => Response.json({ link: url })))).toBeNull();
    expect(vi.mocked(console.error).mock.calls).toEqual([["[billingPortal] portal host not approved", host]]);
    vi.mocked(console.error).mockClear();
  });
it("does not borrow the other mode's hosts or permit unsafe customer paths", async () => {
  DODO_PORTAL_HOSTS.live_mode = ["portal.test.invalid"];
  const fetchImpl = vi.fn<typeof fetch>();
  expect(await createDodoPortal(config, "cus_alice", fetchImpl)).toBeNull();
  DODO_PORTAL_HOSTS.test_mode = ["portal.test.invalid"];
  for (const id of ["../cus_bob", "", "cus_a?send_email=true", "cus_a/b"]) {
    expect(await createDodoPortal(config, id, fetchImpl)).toBeNull();
  }
  expect(fetchImpl).not.toHaveBeenCalled();
});
it("refuses foreign returned host even if approved in the other mode", async () => {
  DODO_PORTAL_HOSTS.test_mode = ["portal.test.invalid"];
  DODO_PORTAL_HOSTS.live_mode = ["portal.live.invalid"];
  expect(await createDodoPortal(config, "cus_alice", provider(async () => Response.json({ link: "https://portal.live.invalid/s" })))).toBeNull();
  expect(vi.mocked(console.error).mock.calls).toEqual([["[billingPortal] portal host not approved", "portal.live.invalid"]]);
  vi.mocked(console.error).mockClear();
});
it.each([301, 302, 307, 308, 400, 500])("refuses %s without retrying or following redirects", async status => {
  DODO_PORTAL_HOSTS.test_mode = ["portal.test.invalid"];
  const fetchImpl = provider(async () => new Response(null, { status, headers: { Location: link } }));
  expect(await createDodoPortal(config, "cus_alice", fetchImpl)).toBeNull();
  expect(fetchImpl).toHaveBeenCalledTimes(2);
});
it.each([{}, { link: 5 }, null, [], { url: link }])("refuses malformed response %j", async body => {
  DODO_PORTAL_HOSTS.test_mode = ["portal.test.invalid"];
  expect(await createDodoPortal(config, "cus_alice", provider(async () => Response.json(body)))).toBeNull();
});
it("bounds streamed bytes, malformed JSON and provider exceptions", async () => {
  DODO_PORTAL_HOSTS.test_mode = ["portal.test.invalid"];
  for (const response of [new Response("{bad"), new Response("x".repeat(MAX_PROVIDER_BODY_BYTES + 1))]) {
    expect(await createDodoPortal(config, "cus_alice", provider(async () => response))).toBeNull();
  }
  expect(await createDodoPortal(config, "cus_alice", provider(() => Promise.reject(new Error(link + config.apiKey))))).toBeNull();
});
it("aborts the request when the declared response is too large", async () => {
  DODO_PORTAL_HOSTS.test_mode = ["portal.test.invalid"];
  const response = new Response("{}", { headers: { "content-length": String(MAX_PROVIDER_BODY_BYTES + 1) } });
  const fetchImpl = provider(async () => response);

  expect(await createDodoPortal(config, "cus_alice", fetchImpl)).toBeNull();
  expect(fetchImpl.mock.calls[1]?.[1]?.signal?.aborted).toBe(true);
  expect(response.bodyUsed).toBe(false);
});
it("aborts on timeout with a sanitized failure", async () => {
  vi.useFakeTimers();
  DODO_PORTAL_HOSTS.test_mode = ["portal.test.invalid"];
  const fetchImpl = vi.fn<typeof fetch>().mockImplementation(async (_url, init) => new Promise((_resolve, reject) => {
    init?.signal?.addEventListener("abort", () => reject(new Error(link)), { once: true });
  }));
  const result = createDodoPortal(config, "cus_alice", fetchImpl);
  await vi.advanceTimersByTimeAsync(DODO_READ_TIMEOUT_MS);
  expect(await result).toBeNull();
  expect(fetchImpl).toHaveBeenCalledTimes(1);
});
