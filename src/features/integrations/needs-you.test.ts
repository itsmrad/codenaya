import { afterEach, describe, expect, test, vi } from "vitest";
import { ConvexError } from "convex/values";

import { showBrowserNotification } from "@/hooks/use-build-signals";

import {
  answerFromList,
  needsYouItems,
  notifyNewApprovals,
  questionsToAnnounce,
  type WaitingApproval,
} from "./needs-you";
import type { Id } from "../../../convex/_generated/dataModel";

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

const nothing = { held: [], outcomes: {}, inChat: new Set<string>(), now: NOW };
const states = (items: ReturnType<typeof needsYouItems>) => items.map((item) => [item.row._id, item.closed]);

afterEach(() => vi.unstubAllGlobals());

describe("needsYouItems", () => {
  test("leaves out a question the chat on screen already shows", () => {
    const items = needsYouItems([row("a"), row("b")], { ...nothing, inChat: new Set(["a"]) });
    expect(states(items)).toEqual([["b", undefined]]);
  });

  test("closes a question at its deadline", () => {
    expect(states(needsYouItems([row("a", { expiresAt: NOW })], nothing))).toEqual([["a", "Expired"]]);
  });

  // Nothing in an open list may move: a second click must not land on the next question.
  test("holds an answered question in its place, closed", () => {
    const held = [row("a"), row("b", { expiresAt: NOW + 90_000 })];
    const items = needsYouItems([held[1]], { ...nothing, held, outcomes: { a: "approved" } });
    expect(states(items)).toEqual([["a", "Answered"], ["b", undefined]]);
  });

  test("shows one the server called expired as expired, never as approved", () => {
    const items = needsYouItems([], { ...nothing, held: [row("a")], outcomes: { a: "expired" } });
    expect(states(items)).toEqual([["a", "Expired"]]);
    expect(items[0].note).toBe("The agent stopped waiting. Nothing ran.");
  });

  test("closes a held question that was answered elsewhere", () => {
    expect(states(needsYouItems([], { ...nothing, held: [row("a")] }))).toEqual([["a", "Answered"]]);
  });
});

describe("answerFromList", () => {
  const answer = (resolve: () => Promise<"expired" | null>) =>
    answerFromList(row("a")._id, "approved", resolve);

  test("reports what the server did", async () => {
    await expect(answer(async () => null)).resolves.toBe("approved");
    await expect(answer(async () => "expired")).resolves.toBe("expired");
  });

  test("a failed answer rejects, so the card shows it", async () => {
    await expect(
      answer(async () => {
        throw new Error("offline");
      }),
    ).rejects.toThrow("offline");
  });

  test("an answer given elsewhere first is not reported as ours", async () => {
    await expect(
      answer(async () => {
        throw new ConvexError({ code: "CONFLICT", message: "This request was already denied" });
      }),
    ).resolves.toBe("elsewhere");
  });
});

describe("notifyNewApprovals", () => {
  const notify = (overrides: Partial<Parameters<typeof notifyNewApprovals>[1]> = {}, rows = [row("a")]) => {
    const show = vi.fn();
    const seen = notifyNewApprovals(rows, { seen: [], now: NOW, hidden: true, enabled: true, show, ...overrides });
    return { show, seen };
  };

  test("tells a hidden tab about a new question once, without its arguments", () => {
    const { show, seen } = notify();
    expect(show).toHaveBeenCalledTimes(1);
    expect(show.mock.calls[0][0]).toMatchObject({
      tag: "codenaya-approval-a",
      body: "Shop: GitHub is waiting for your approval.",
    });
    expect(JSON.stringify(show.mock.calls[0])).not.toContain("secret plan");
    // A reload passes what was stored, and nothing is sent again.
    expect(notify({ seen }).show).not.toHaveBeenCalled();
  });

  test.each([
    ["a visible tab", { hidden: false }],
    ["the setting off", { enabled: false }],
  ])("sends nothing with %s, and still counts the question as seen", (_, overrides) => {
    const { show, seen } = notify(overrides);
    expect(show).not.toHaveBeenCalled();
    expect(seen).toEqual(["a"]);
  });

  test("ignores a lapsed question and keeps the stored list short", () => {
    expect(notify({}, [row("a", { expiresAt: NOW })]).show).not.toHaveBeenCalled();
    const seen = notify({ seen: Array.from({ length: 200 }, (_, i) => `old-${i}`) }).seen;
    expect(seen).toHaveLength(200);
    expect(seen.at(-1)).toBe("a");
  });
});

describe("showBrowserNotification", () => {
  test.each(["default", "denied"])("never asks or sends while permission is %s", (permission) => {
    const Notification = Object.assign(vi.fn(), { permission, requestPermission: vi.fn() });
    vi.stubGlobal("window", { Notification });
    vi.stubGlobal("Notification", Notification);
    showBrowserNotification("Title", {});
    expect(Notification).not.toHaveBeenCalled();
    expect(Notification.requestPermission).not.toHaveBeenCalled();
  });
});

describe("questionsToAnnounce", () => {
  test("announces a question once, and not one the chat already announced", () => {
    const heard = new Set<string>();
    const rows = [row("a"), row("chat")];
    const inChat = new Set(["chat"]);
    expect(questionsToAnnounce(rows, { heard, inChat, now: NOW })).toBe(
      "Needs you: Shop is waiting for your approval to run create_issue.",
    );
    // Leaving that project brings the question into the list without announcing it again.
    expect(questionsToAnnounce(rows, { heard, inChat: new Set(), now: NOW })).toBeNull();
    expect(questionsToAnnounce([...rows, row("b"), row("c")], { heard, inChat: new Set(), now: NOW })).toBe(
      "Needs you: 2 new questions are waiting.",
    );
  });
});
