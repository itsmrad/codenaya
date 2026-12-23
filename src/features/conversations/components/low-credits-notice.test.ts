import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { AUTO_MODEL_ID } from "@/features/ai-providers/auto-route";
import type { PublicCatalogModel } from "@/features/ai-providers/catalog";

import { LowCreditsNotice } from "./low-credits-notice";

const SONNET_ID = "anthropic/claude-sonnet-5.5";

const harness = vi.hoisted(() => ({
  loading: false,
  blocked: false,
  paid: false,
  usage: {
    isLow: false,
    day: { left: 20, total: 60, percentLeft: 33 },
    month: { left: 200, total: 300, percentLeft: 67 },
  },
  models: [
    {
      id: "openai/gpt-6-luna",
      name: "GPT-6 Luna",
      vendor: "OpenAI",
      vision: true,
      access: "everyone",
      pricing: { mode: "blended", usdPerMTok: 1 },
    },
    {
      id: "anthropic/claude-sonnet-5.5",
      name: "Claude Sonnet 5.5",
      vendor: "Anthropic",
      vision: true,
      access: "everyone",
      pricing: { mode: "split", inputUsdPerMTok: 2, outputUsdPerMTok: 10 },
    },
  ] as PublicCatalogModel[],
}));

vi.mock("next/link", () => ({
  default: ({ href, children }: { href: string; children: ReactNode }) =>
    createElement("a", { href }, children),
}));

vi.mock("@/features/billing/hooks/use-credit-usage", () => ({
  useCreditUsage: () => {
    if (harness.loading) return undefined;
    const { day, month } = harness.usage;
    const today = day.left <= month.left;
    return {
      blocked: harness.blocked,
      left: today ? day.left : month.left,
      period: harness.paid ? null : today ? "today" : "this month",
      ...harness.usage,
    };
  },
}));

vi.mock("@/features/ai-providers/hooks/use-ai-providers", () => ({
  usePlatformModelsOrCatalog: () => ({
    models: harness.models,
    defaultModelId: "openai/gpt-6-luna",
    promoModelIds: [],
  }),
}));

const render = (modelId?: string) =>
  renderToStaticMarkup(createElement(LowCreditsNotice, { modelId }));

beforeEach(() => {
  harness.loading = false;
  harness.blocked = false;
  harness.paid = false;
  harness.usage = {
    isLow: false,
    day: { left: 20, total: 60, percentLeft: 33 },
    month: { left: 200, total: 300, percentLeft: 67 },
  };
});

describe("LowCreditsNotice", () => {
  it("says nothing while usage loads, even for a moment at a reset", () => {
    harness.loading = true;
    expect(render(SONNET_ID)).toBe("");
  });

  it("tells a held user platform AI is unavailable, whatever their balance", () => {
    harness.blocked = true;
    expect(render(SONNET_ID)).toContain("Platform AI is unavailable for this account.");
    // A hold stops the run too, so don't promise the swarm finishes.
    const swarm = renderToStaticMarkup(createElement(LowCreditsNotice, { continuingSwarm: true }));
    expect(swarm).toContain("Platform AI is unavailable");
    expect(swarm).not.toContain("let it finish");
  });

  it("names no period for paid credits, which don't renew at a reset", () => {
    harness.paid = true;
    harness.usage.day = { left: 7, total: 30, percentLeft: 23 };
    expect(render(SONNET_ID)).toContain("Only 7 credits left (~12 needed to start).");
  });

  it("stays hidden when not low and remaining credits cover minRunCredits(model.pricing)", () => {
    expect(render(SONNET_ID)).toBe("");
  });

  it("warns when remaining credits are below minRunCredits(model.pricing) even if above 20%", () => {
    // 30k in + 2k out at $2/$10 * 1.5x / $0.01 = 12 credits
    harness.usage.day = { left: 7, total: 30, percentLeft: 23 };
    const html = render(SONNET_ID);
    expect(html).toContain("Only 7 credits left today (~12 needed to start).");
  });

  it("warns for Auto when 15 remain and every route needs 20, ignoring the synthetic entry", () => {
    const models = harness.models;
    harness.usage.day = { left: 15, total: 60, percentLeft: 25 };
    harness.models = [
      { id: AUTO_MODEL_ID, name: "Auto", vendor: "Picks per task", vision: true, access: "everyone" },
      ...models.map((model) => ({
        ...model,
        pricing: { mode: "blended" as const, usdPerMTok: 4 },
      })),
    ];
    try {
      expect(render(AUTO_MODEL_ID)).toContain("Only 15 credits left today (~20 needed to start).");
    } finally {
      harness.models = models;
    }
  });

  it("stays hidden for Auto when a cheaper route covers 15 remaining credits", () => {
    harness.usage.day = { left: 15, total: 60, percentLeft: 25 };
    expect(render(AUTO_MODEL_ID)).toBe("");
  });

  it("does not show needed to start for Auto when a cheaper route is affordable", () => {
    harness.usage.isLow = true;
    harness.usage.day = { left: 7, total: 60, percentLeft: 12 };
    const html = render(AUTO_MODEL_ID);
    expect(html).toContain("Only 7 credits left today.");
    expect(html).not.toContain("needed to start");
  });
});

it("announces continuation from the persisted swarm even after the composer model changes", () => {
  harness.usage.isLow = true;
  harness.usage.month.left = 0;
  const html = renderToStaticMarkup(createElement(LowCreditsNotice, { modelId: "other-model", continuingSwarm: true }));
  expect(html).toContain("You have 0 credits left. Your swarm is already underway, and we’ll let it finish.");
  expect(html).toContain('role="status"');
  expect(html).toContain('aria-live="polite"');
  expect(html).not.toContain("needed to start");
  const ended = renderToStaticMarkup(createElement(LowCreditsNotice, { continuingSwarm: false }));
  expect(ended).toContain("No credits left this month");
  expect(ended).not.toContain("already underway");
});
it("shows continuation at 19 without the new-swarm start warning", () => {
  harness.usage.month.left = 19;
  harness.usage.day.left = 60;
  const active = renderToStaticMarkup(createElement(LowCreditsNotice, { continuingSwarm: true, swarmMode: true }));
  expect(active).toContain("You have 19 credits left. Your swarm is already underway");
  expect(active).not.toContain("needed to start");
  const next = renderToStaticMarkup(createElement(LowCreditsNotice, { swarmMode: true }));
  expect(next).toContain("~20 needed to start");
});
