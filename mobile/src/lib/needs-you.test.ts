import { describe, expect, it } from "vitest";

import type { Id } from "../../../convex/_generated/dataModel";
import { needsYouQuestion, nextNeedsYouLookAt, waitingNeedsYou, type WaitingApproval, type WaitingQuestion } from "./needs-you";

const NOW = 1_000_000;

const row = (id: string, overrides: Partial<WaitingApproval> = {}): WaitingApproval => ({
  _id: id as Id<"mcpApprovals">,
  projectId: "p1" as Id<"projects">,
  projectName: "Shop",
  providerId: "github",
  providerName: "GitHub",
  toolName: "create_issue",
  argsPreview: '{"title":"secret plan"}',
  expiresAt: NOW + 60_000,
  ...overrides,
});

const question: WaitingQuestion = {
  _id: "q" as Id<"runQuestions">,
  projectId: "p1" as Id<"projects">,
  projectName: "Shop",
  conversationId: "c1" as Id<"conversations">,
  messageId: "m1" as Id<"messages">,
  question: "Which database?",
  detail: undefined,
  options: [{ id: "sql", label: "Postgres" }],
  allowText: undefined,
  expiresAt: NOW + 30_000,
};

describe("waitingNeedsYou", () => {
  it("puts questions and approvals in one list, the first to lapse first", () => {
    expect(waitingNeedsYou([row("a"), question], NOW).map(needsYouQuestion)).toEqual([
      "Which database?",
      "GitHub wants to run create_issue",
    ]);
  });

  it("names the account the call goes to", () => {
    expect(needsYouQuestion(row("a", { providerName: "GitHub (Work)" }))).toBe("GitHub (Work) wants to run create_issue");
  });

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

describe("nextNeedsYouLookAt", () => {
  it("looks again at the soonest question that has not lapsed", () => {
    expect(
      nextNeedsYouLookAt(
        [row("gone", { expiresAt: NOW - 1 }), row("soon", { expiresAt: NOW + 10_000 }), row("late", { expiresAt: NOW + 90_000 })],
        NOW,
      ),
    ).toBe(NOW + 10_000);
  });

  it("sets no timer when every question has lapsed", () => {
    expect(nextNeedsYouLookAt([row("gone", { expiresAt: NOW - 5_000 })], NOW)).toBeNull();
    expect(nextNeedsYouLookAt([], NOW)).toBeNull();
  });
});

describe("needsYouQuestion", () => {
  it("uses the web card's words", () => {
    expect(needsYouQuestion(row("a"))).toBe("GitHub wants to run create_issue");
  });
});
