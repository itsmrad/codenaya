import { describe, expect, it } from "vitest";

import type { Id } from "../../../convex/_generated/dataModel";
import { needsYouQuestion, waitingNeedsYou, type WaitingApproval } from "./needs-you";

const NOW = 1_000_000;

const row = (id: string, overrides: Partial<WaitingApproval> = {}): WaitingApproval => ({
  _id: id as Id<"mcpApprovals">,
  projectId: "p1" as Id<"projects">,
  projectName: "Shop",
  providerId: "github",
  toolName: "create_issue",
  argsPreview: '{"title":"secret plan"}',
  expiresAt: NOW + 60_000,
  ...overrides,
});

describe("waitingNeedsYou", () => {
  it("keeps questions that have not lapsed, soonest first", () => {
    const items = waitingNeedsYou(
      [row("late", { expiresAt: NOW + 90_000 }), row("soon", { expiresAt: NOW + 10_000 }), row("gone", { expiresAt: NOW })],
      NOW,
    );
    expect(items.map((item) => item._id)).toEqual(["soon", "late"]);
  });

  it("is empty when nothing is waiting", () => {
    expect(waitingNeedsYou([], NOW)).toEqual([]);
    expect(waitingNeedsYou([row("gone", { expiresAt: NOW - 1 })], NOW)).toEqual([]);
  });
});

describe("needsYouQuestion", () => {
  it("uses the web card's words", () => {
    expect(needsYouQuestion(row("a"))).toBe("GitHub wants to run create_issue");
  });
});
