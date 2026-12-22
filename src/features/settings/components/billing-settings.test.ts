import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";

import { accountAvailability, type AvailabilityInput } from "@/features/billing/entitlement";

const query = vi.hoisted(() => ({ result: undefined as unknown }));
vi.mock("convex/react", () => ({ useQuery: () => query.result }));

import { BillingSettings } from "./billing-settings";

const NOW = Date.UTC(2026, 10, 19, 10);
const DAY = 24 * 60 * 60 * 1000;
const period = {
  _id: "lot", kind: "current_period" as const, quantity: 2000, consumed: 0, revoked: 0,
  serviceStart: NOW - DAY, serviceEnd: NOW + 29 * DAY, expiresAt: NOW + 29 * DAY,
};

const render = (input: Partial<AvailabilityInput> = {}) => {
  query.result = accountAvailability(
    { account: null, enabled: true, periodLots: [], activeLots: [], debt: 0, deleted: false, held: false, ...input }, NOW,
  );
  return renderToStaticMarkup(createElement(BillingSettings, { enabled: true, topUpsEnabled: true }));
};
const pro = { periodLots: [period], activeLots: [period] };

beforeEach(() => {
  query.result = undefined;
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
