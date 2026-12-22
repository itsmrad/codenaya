import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";

import type { EntitlementView } from "@/features/billing/entitlement";
import { UsageSettings } from "./usage-settings";

const harness = vi.hoisted(() => ({ summary: undefined as unknown }));
vi.mock("next/link", () => ({
  default: ({ href, children }: { href: string; children: ReactNode }) => createElement("a", { href }, children),
}));
vi.mock("@/features/billing/hooks/use-billing-summary", () => ({ useBillingSummary: () => harness.summary }));
vi.mock("@/features/ai-providers/hooks/use-ai-providers", () => ({ useAiPreferences: () => undefined }));

const FREE: EntitlementView = {
  plan: "free",
  paidThroughMs: null,
  platformAllowed: true,
  reason: null,
  billingEnabled: false,
  creditsLeft: 15,
  paidCreditsRemaining: 0,
  freeRemaining: 15,
  debt: 0,
  dayLeft: 55,
  dayResetsAt: Date.UTC(2026, 11, 23),
  monthResetsAt: Date.UTC(2027, 0, 1),
  nextChangeAt: null,
};

const render = (summary: EntitlementView | undefined) => {
  harness.summary = summary;
  return renderToStaticMarkup(createElement(UsageSettings));
};
const PAID = "Paid credits";
const OWED = "Credits owed";
const UNAVAILABLE = "Platform AI is unavailable for this account.";

it("shows a Free user today and this month, and nothing about paid credits", () => {
  const html = render(FREE);
  expect(html).toContain("Free plan. ");
  expect(html).toContain('aria-label="Today: credits left"');
  expect(html).toContain('aria-label="This month: credits left"');
  for (const text of [PAID, OWED, UNAVAILABLE]) expect(html).not.toContain(text);
});

it("shows a paid period's credits and end instead of the Free bars", () => {
  const html = render({
    ...FREE, plan: "pro", billingEnabled: true, creditsLeft: 1_400, paidCreditsRemaining: 1_500, freeRemaining: null,
    debt: 100, dayLeft: null, paidThroughMs: Date.UTC(2027, 0, 10),
  });
  expect(html).toContain("Pro plan. ");
  expect(html).toContain("1,500");
  expect(html).toContain("Paid through ");
  expect(html).toContain(OWED);
  expect(html).toContain("leaves 1,400 to use now");
  expect(html).not.toContain("credits left\"");
});

it("shows a held user no spendable credits", () => {
  const html = render({
    ...FREE, billingEnabled: true, platformAllowed: false, reason: "on_hold", creditsLeft: 0, paidCreditsRemaining: 4_321,
  });
  expect(html).toContain(UNAVAILABLE);
  expect(html).not.toContain("4,321");
  expect(html).not.toContain(PAID);
  expect(html).not.toContain("credits left\"");
});

it("shows loading, never a block or an empty balance, while the summary loads", () => {
  const html = render(undefined);
  expect(html).toContain("Loading usage...");
  expect(html).not.toContain(UNAVAILABLE);
});
