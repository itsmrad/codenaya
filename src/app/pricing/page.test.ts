import { type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";

import { connection } from "next/server";

import PricingPage from "./page";

vi.mock("next/server", () => ({ connection: vi.fn(async () => {}) }));
vi.mock("@/components/landing/public-shell", () => ({
  PublicShell: ({ children }: { children: ReactNode }) => children,
}));
// Closed answers aren't in the markup; render them all.
vi.mock("@/components/ui/accordion", () => {
  const Open = ({ children }: { children?: ReactNode }) => children;
  return { Accordion: Open, AccordionContent: Open, AccordionItem: Open, AccordionTrigger: Open };
});

afterEach(() => vi.unstubAllEnvs());

const render = async (billing: string, topUps: string) => {
  vi.stubEnv("CODENAYA_BILLING_ENABLED", billing);
  vi.stubEnv("CODENAYA_BILLING_TOP_UPS_ENABLED", topUps);
  const html = renderToStaticMarkup(await PricingPage());
  expect(connection).toHaveBeenCalled();
  return html;
};

it("offers top-ups while they are on sale", async () => {
  const html = await render("true", "true");
  expect(html).toContain("Top-ups: $10 for 1,000 credits");
  expect(html).toContain(">Credit top-ups<");
  expect(html).toContain("Pro members can buy top-ups");
});

it.each([["true", ""], ["", "true"]])("sells no top-ups with billing=%j, top-ups=%j", async (billing, topUps) => {
  const html = await render(billing, topUps);
  expect(html).not.toContain("$10");
  expect(html).not.toContain(">Credit top-ups<");
  expect(html).toContain("Credit top-ups aren&#x27;t on sale.");
});
