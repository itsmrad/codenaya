import { afterEach, describe, expect, test, vi } from "vitest";
import { ConvexError } from "convex/values";

import { showBrowserNotification } from "@/hooks/use-build-signals";

import {
  answerFromList,
  answerQuestionFromList,
  latchElsewhere,
  needsYouItems,
  notifyNewApprovals,
  providerName,
  questionsToAnnounce,
  shownInChat,
  type WaitingApproval,
  type WaitingQuestion,
} from "./needs-you";
import type { Id } from "../../../convex/_generated/dataModel";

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

const question = (id: string, overrides: Partial<WaitingQuestion> = {}): WaitingQuestion => ({
  _id: id as Id<"runQuestions">,
  projectId: "p1" as Id<"projects">,
  projectName: "Shop",
  conversationId: "c1" as Id<"conversations">,
  messageId: "m1" as Id<"messages">,
  question: "Which database?",
  detail: undefined,
  options: [{ id: "sql", label: "Postgres" }],
  allowText: undefined,
  expiresAt: NOW + 60_000,
  ...overrides,
});

const nothing = { held: [], outcomes: {}, offChat: new Set(["a", "b"]), now: NOW };
const states = (items: ReturnType<typeof needsYouItems>) => items.map((item) => [item.row._id, item.closed]);

afterEach(() => vi.unstubAllGlobals());

test("falls back to the provider's id while the backend does not send its name", () => {
  expect(providerName(row("a"))).toBe("GitHub");
  expect(providerName(row("a", { providerName: undefined }))).toBe("github");
});

describe("needsYouItems", () => {
  test("lists only what was looked for in the chat and not found", () => {
    const items = needsYouItems([row("a"), row("b"), row("new")], { ...nothing, offChat: new Set(["b"]) });
    expect(states(items)).toEqual([["b", undefined]]);
  });

  test("puts a newcomer below what an open list holds, whatever its deadline", () => {
    const held = [row("a")];
    const items = needsYouItems([row("b", { expiresAt: NOW + 1 }), held[0]], { ...nothing, held });
    expect(states(items)).toEqual([["a", undefined], ["b", undefined]]);
  });

  test("never drops a held card because the chat now shows it", () => {
    const held = [row("a"), row("b")];
    const items = needsYouItems(held, { ...nothing, held, offChat: new Set() });
    expect(states(items)).toEqual([["a", undefined], ["b", undefined]]);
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

describe("latchElsewhere", () => {
  test("a question answered elsewhere never turns into expired at its deadline", () => {
    const held = [row("a")];
    const outcomes = latchElsewhere({}, { held, rows: [], now: NOW });
    const later = needsYouItems([], { ...nothing, held, outcomes, now: NOW + 120_000 });
    expect(states(later)).toEqual([["a", "Answered"]]);
    expect(later[0].note).not.toContain("Nothing ran");
    expect(later[0].note).toBe("No longer waiting.");
    expect(later[0].note).not.toContain("somewhere else");
  });

  test("an expired drop is not latched as answered somewhere else", () => {
    const held = [row("a", { expiresAt: NOW })];
    expect(latchElsewhere({}, { held, rows: [], now: NOW })).toEqual({});
    const items = needsYouItems([], { ...nothing, held, now: NOW });
    expect(states(items)).toEqual([["a", "Expired"]]);
    expect(items[0].note).toBe("The agent stopped waiting. Nothing ran.");
  });

  test("leaves one that dropped after its deadline, and one already answered here", () => {
    const outcomes = { b: "approved" as const };
    const held = [row("a", { expiresAt: NOW }), row("b")];
    expect(latchElsewhere(outcomes, { held, rows: [], now: NOW })).toBe(outcomes);
  });
});

describe("shownInChat", () => {
  /** A browser without checkVisibility(): the prompts are plain boxes. */
  const page = (prompts: Record<string, { visibility: string; width: number }>) => {
    vi.stubGlobal("document", {
      querySelector: (selector: string) => {
        const box = prompts[selector.split('"')[1]];
        return box ? { ...box, getBoundingClientRect: () => box } : null;
      },
    });
    vi.stubGlobal("getComputedStyle", (element: { visibility: string }) => element);
  };

  test("counts a prompt only when it is visible and has room", () => {
    page({
      shown: { visibility: "visible", width: 320 },
      hiddenTab: { visibility: "hidden", width: 320 },
      closedPanel: { visibility: "visible", width: 0 },
    });
    const rows = ["shown", "hiddenTab", "closedPanel", "absent"].map((id) => row(id));
    expect([...shownInChat(rows)]).toEqual(["shown"]);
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

  test.each([
    ["denied", "elsewhere"],
    ["expired", "expired"],
  ])("a conflict with a %s question reads as %s", async (status, outcome) => {
    await expect(
      answer(async () => {
        throw new ConvexError({ code: "CONFLICT", message: `This request was already ${status}`, status });
      }),
    ).resolves.toBe(outcome);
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
    expect(questionsToAnnounce(rows, { heard, inChat, now: NOW })?.text).toBe(
      "Needs you: Shop is waiting for your approval to run create_issue.",
    );
    // Leaving that project brings the question into the list without announcing it again.
    expect(questionsToAnnounce(rows, { heard, inChat: new Set(), now: NOW })).toBeNull();
    expect(questionsToAnnounce([...rows, row("b"), row("c")], { heard, inChat: new Set(), now: NOW })?.text).toBe(
      "Needs you: 2 new questions are waiting.",
    );
  });

  test("tells two questions with the same words apart, so both are read", () => {
    const heard = new Set<string>();
    const ask = (rows: WaitingApproval[]) => questionsToAnnounce(rows, { heard, inChat: new Set(), now: NOW })!;
    const first = ask([row("a")]);
    const second = ask([row("a"), row("b")]);
    expect(second.text).toBe(first.text);
    expect(second.id).not.toBe(first.id);
  });
});

describe("the agent's own questions", () => {
  test("wait in the same list as approvals", () => {
    const items = needsYouItems([row("a"), question("b", { expiresAt: NOW + 1 })], nothing);
    expect(states(items)).toEqual([["b", undefined], ["a", undefined]]);
  });

  test("a lapsed one doesn't claim that nothing ran, because the agent may have gone on", () => {
    const [item] = needsYouItems([question("b", { expiresAt: NOW })], nothing);
    expect(item).toMatchObject({ closed: "Expired", note: "The agent stopped waiting." });
  });

  test.each([
    ["recorded", "answered", "The agent has your answer."],
    ["answered", "elsewhere", "No longer waiting."],
    ["expired", "expired", "The agent stopped waiting."],
  ] as const)("an answer the server calls %s closes the card", async (result, outcome, note) => {
    const answer = vi.fn(async () => result);
    const held = [question("b")];
    await expect(answerQuestionFromList(held[0]._id, { text: "SQLite" }, answer)).resolves.toBe(outcome);
    expect(answer).toHaveBeenCalledWith({ id: "b", text: "SQLite" });
    expect(needsYouItems([], { ...nothing, held, outcomes: { b: outcome } })[0].note).toBe(note);
  });

  test("a notification says that there is a question, not what it is; the page reads it out", () => {
    const show = vi.fn();
    notifyNewApprovals([question("b")], { seen: [], now: NOW, hidden: true, enabled: true, show });
    expect(show.mock.calls[0][0].body).toBe("Shop: the agent has a question for you.");
    expect(questionsToAnnounce([question("b")], { heard: new Set(), inChat: new Set(), now: NOW })?.text).toBe(
      "Needs you: Shop asks: Which database?",
    );
  });
});
