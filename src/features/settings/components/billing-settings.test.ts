import { getFunctionName } from "convex/server";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";

import { accountAvailability, type AvailabilityInput } from "@/features/billing/entitlement";

const query = vi.hoisted(() => ({ result: undefined as unknown, management: undefined as unknown, args: {} as Record<string, unknown> }));
vi.mock("convex/react", () => ({
  useQuery: (ref: Parameters<typeof getFunctionName>[0], args: unknown) => {
    const name = getFunctionName(ref);
    query.args[name] = args;
    return name === "billingLifecycle:mine" ? query.management : query.result;
  },
}));

import { BillingSettings } from "./billing-settings";

const NOW = Date.UTC(2026, 10, 19, 10);
const DAY = 24 * 60 * 60 * 1000;
const period = {
  _id: "lot", kind: "current_period" as const, quantity: 2000, consumed: 0, revoked: 0,
  serviceStart: NOW - DAY, serviceEnd: NOW + 29 * DAY, expiresAt: NOW + 29 * DAY,
};

const NO_ACCOUNT = { hasBillingAccount: false, renewal: "none", dateMs: null, pending: false, canCancel: false, canResume: false, ended: false };
const ACCOUNT = { ...NO_ACCOUNT, hasBillingAccount: true, renewal: "renews", dateMs: Date.UTC(2100, 0, 15), canCancel: true };

const render = (input: Partial<AvailabilityInput> = {}, props: { enabled?: boolean; topUpsEnabled?: boolean } = {}) => {
  query.result = accountAvailability(
    { account: null, enabled: true, periodLots: [], activeLots: [], debt: 0, deleted: false, held: false, ...input }, NOW,
  );
  return renderToStaticMarkup(createElement(BillingSettings, { enabled: true, topUpsEnabled: true, ...props }));
};
const pro = { periodLots: [period], activeLots: [period] };

beforeEach(() => {
  query.result = undefined;
  query.management = NO_ACCOUNT;
});

it("shows Free with its 20 credits and only the Pro button", () => {
  const html = render();
  expect(html).toMatch(/Available to use now<\/span><span[^>]*>20</);
  expect(html).toContain("Subscribe to Pro");
  expect(html).not.toContain("Buy 1,000 credits");
});

it("shows Pro's credits net of what is owed, and only the top-up button", () => {
  const html = render({ ...pro, debt: 100 });
  expect(html).toContain("paid through");
  expect(html).toMatch(/Available to use now<\/span><span[^>]*>1,900</);
  expect(html).toMatch(/Credits owed<\/span><span[^>]*>100</);
  expect(html).toContain("Buy 1,000 credits");
  expect(html).not.toContain("Subscribe to Pro");
});

it("hides the top-up button when top-ups are off", () => {
  expect(render(pro, { topUpsEnabled: false })).not.toContain("Buy 1,000 credits");
});

it.each([
  { state: { held: true }, copy: "on hold" },
  { state: { deleted: true }, copy: "has been deleted" },
])("a blocked account sees no balance and no buttons: $copy", ({ state, copy }) => {
  const html = render({ ...pro, ...state });
  expect(html).toContain(copy);
  expect(html).toMatch(/Available to use now<\/span><span[^>]*>0</);
  expect(html).not.toContain("2,000");
  expect(html).not.toContain("Paid credits");
  expect(html).not.toContain("<button");
});

it("shows no buttons while loading or when billing is off", () => {
  const html = (enabled: boolean) => renderToStaticMarkup(createElement(BillingSettings, { enabled, topUpsEnabled: true }));
  expect(html(true)).not.toContain("<button");
  expect(html(false)).toContain("enabled yet");
  expect(html(false)).not.toContain("<button");
});

it("keeps the subscription controls, and nothing to buy, while checkout is off", () => {
  query.management = ACCOUNT;
  const html = render(pro, { enabled: false });
  expect(html).toContain("Current plan");
  expect(html).toContain("Manage billing");
  expect(html).toContain("Cancel subscription");
  expect(html).not.toContain("enabled yet");
  expect(html).not.toContain("Buy 1,000 credits");
  expect(render({}, { enabled: false })).not.toContain("Subscribe to Pro");
});

it("reads no summary and doesn't say billing is off while it is still finding out", () => {
  query.management = undefined;
  const html = render({}, { enabled: false });
  expect(html).toContain("Loading billing");
  expect(html).not.toContain("enabled yet");
  expect(query.args["billingSummary:mine"]).toBe("skip");
});

it("keeps the controls for a held account, without promising it Pro", () => {
  query.management = ACCOUNT;
  const html = render({ ...pro, held: true });
  expect(html).toContain("on hold");
  expect(html).toContain("Cancel subscription");
  expect(html).toContain("Manage billing");
  expect(html).not.toContain("Continue my subscription");
});
