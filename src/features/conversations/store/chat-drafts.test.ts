// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Id } from "../../../../convex/_generated/dataModel";

/** Newer Node versions define an empty `localStorage` of their own over the test DOM's. */
class FakeStorage {
  private items = new Map<string, string>();
  get length() {
    return this.items.size;
  }
  getItem = (key: string) => this.items.get(key) ?? null;
  setItem = (key: string, value: string) => void this.items.set(key, value);
  removeItem = (key: string) => void this.items.delete(key);
  clear = () => this.items.clear();
  key = (index: number) => [...this.items.keys()][index] ?? null;
}

/** A fresh copy of the module, as after a reload: storage stays, memory goes. */
const load = async () => {
  vi.resetModules();
  return import("./chat-drafts");
};
type Drafts = Awaited<ReturnType<typeof load>>;

const context = { fileName: "App.tsx", content: "const a = 1;", startLine: 3, endLine: 3 };
const element = { tag: "button", text: "Save", domPath: "body > button", outerHTML: "<button>Save</button>" };
const followUp = { text: "Add a footer", afterMessageId: "run" as Id<"messages"> };
// Built here, so no scanner takes the source for a leak.
const secret = ["sk", "live", "a1".repeat(12)].join("_");

let drafts: Drafts;
let a: string;
let b: string;

beforeEach(async () => {
  vi.stubGlobal("localStorage", new FakeStorage());
  drafts = await load();
  a = drafts.chatDraftKey("project_a", "conversation_1");
  b = drafts.chatDraftKey("project_b", "conversation_2");
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("chat drafts", () => {
  it("belong to one project and conversation", () => {
    drafts.updateChatDraft(a, { text: "for A" });
    expect(drafts.readChatDraft(b).text).toBe("");
    expect(drafts.readChatDraft(drafts.chatDraftKey("project_a", "other")).text).toBe("");
    expect(drafts.readChatDraft(a).text).toBe("for A");
  });

  it("keep an unanswered send marked across a reload", async () => {
    drafts.updateChatDraft(a, { text: "make it blue", unconfirmed: true });
    expect((await load()).readChatDraft(a)).toMatchObject({ text: "make it blue", unconfirmed: true });
  });

  it("survive a reload, with code, elements and how many images were lost", async () => {
    drafts.setActiveChatDraft(a);
    drafts.updateChatDraft(a, { text: "make it blue", imageCount: 2 });
    drafts.addChatContext(context);
    drafts.addChatElement(element);

    const restored = (await load()).readChatDraft(a);
    expect(restored).toMatchObject({ text: "make it blue", contexts: [context], elements: [element], imageCount: 2 });
  });

  it("leave nothing in storage once empty", () => {
    drafts.updateChatDraft(a, { text: "hi" });
    drafts.updateChatDraft(a, { text: "" });
    expect(localStorage.length).toBe(0);
  });

  it("move into the first conversation, after anything already there", () => {
    const fresh = drafts.chatDraftKey("project_a", null);
    drafts.updateChatDraft(fresh, { text: "typed early", imageCount: 1 });
    drafts.updateChatDraft(a, { text: "saved" });
    drafts.adoptNewChatDraft("project_a", "conversation_1");
    expect(drafts.readChatDraft(a)).toMatchObject({ text: "saved\ntyped early", imageCount: 1 });
    expect(drafts.readChatDraft(fresh).text).toBe("");
    // Nothing left to move, so a second call changes nothing.
    drafts.adoptNewChatDraft("project_a", "conversation_1");
    expect(drafts.readChatDraft(a).text).toBe("saved\ntyped early");
  });

  it("get an unsent message back before what was typed since", () => {
    drafts.updateChatDraft(a, { text: "next thought" });
    drafts.restoreChatDraft(a, { text: "not sent", contexts: [{ ...context, id: "c" }], elements: [], imageCount: 0 });
    expect(drafts.readChatDraft(a)).toMatchObject({ text: "not sent\nnext thought", contexts: [context] });
  });

  it("take at most the elements a message may have", () => {
    drafts.setActiveChatDraft(a);
    expect([1, 2, 3, 4].map(() => drafts.addChatElement(element))).toEqual([true, true, true, false]);
    drafts.setActiveChatDraft(null);
    expect(drafts.addChatElement(element)).toBe(false);
  });
});

describe("stored drafts", () => {
  it.each(["{not json", "null", "[]", '"text"'])("read %s as empty", async (raw) => {
    localStorage.setItem(a, raw);
    expect((await load()).readChatDraft(a)).toEqual(drafts.EMPTY_DRAFT);
  });

  it("keep what still reads in an older shape", async () => {
    localStorage.setItem(a, JSON.stringify({ text: "kept", contexts: [{ file: "x" }], elements: "none", followUp: {} }));
    expect((await load()).readChatDraft(a)).toEqual({ ...drafts.EMPTY_DRAFT, text: "kept", followUp: undefined });
  });

  it("never hold a secret the credential guard refuses", async () => {
    drafts.updateChatDraft(a, { text: "use this key" });
    drafts.updateChatDraft(a, { text: `use ${secret}` });
    expect(drafts.readChatDraft(a).text).toContain(secret);
    expect(localStorage.getItem(a)).toBeNull();

    drafts.updateChatDraft(a, { text: "clean", contexts: [{ ...context, id: "c", content: `key = "${secret}"` }] });
    expect(localStorage.getItem(a)).toBeNull();

    drafts.updateChatDraft(a, { contexts: [] });
    drafts.setFollowUp(a, { ...followUp, text: `then ${secret}` });
    expect(localStorage.getItem(a)).not.toContain(secret);
    const restored = (await load()).readChatDraft(a);
    expect(restored.text).toBe("clean");
    expect(restored.followUp).toBeUndefined();
  });

  it("drops only the picked element that holds a key-like string", async () => {
    drafts.updateChatDraft(a, {
      text: "make it blue",
      elements: [
        { ...element, key: "ok" },
        { ...element, key: "secret", outerHTML: `<button data-key="${secret}">Save</button>` },
      ],
    });
    expect(drafts.readChatDraft(a).elements).toHaveLength(2);
    const stored = JSON.parse(localStorage.getItem(a)!);
    expect(stored.elements).toEqual([{ ...element, key: "ok" }]);
    expect(stored.text).toBe("make it blue");
    expect((await load()).readChatDraft(a).elements).toEqual([{ ...element, key: "ok" }]);
  });

  it("ignores and deletes a draft older than 30 days", async () => {
    drafts.updateChatDraft(a, { text: "fresh" });
    const stored = JSON.parse(localStorage.getItem(a)!);
    localStorage.setItem(a, JSON.stringify({ ...stored, savedAt: Date.now() - 31 * 24 * 60 * 60 * 1000 }));
    localStorage.setItem(b, JSON.stringify({ text: "also old", savedAt: Date.now() - 31 * 24 * 60 * 60 * 1000 }));
    const restored = await load();
    expect(restored.readChatDraft(a)).toEqual(restored.EMPTY_DRAFT);
    expect(localStorage.getItem(a)).toBeNull();
    expect(restored.readChatDraft(b).text).toBe("");
    expect(localStorage.getItem(b)).toBeNull();
  });

  it("clears every draft under the shared prefix, in memory and in storage", async () => {
    drafts.updateChatDraft(a, { text: "for A" });
    drafts.updateChatDraft(b, { text: "for B" });
    localStorage.setItem("other", "keep");
    const { clearAllChatDrafts } = await import("./clear-chat-drafts");
    clearAllChatDrafts();
    expect(drafts.readChatDraft(a).text).toBe("");
    expect(drafts.readChatDraft(b).text).toBe("");
    expect(localStorage.getItem(a)).toBeNull();
    expect(localStorage.getItem(b)).toBeNull();
    expect(localStorage.getItem("other")).toBe("keep");
  });

  it("work in memory when storage is full, without leaving an older copy", () => {
    drafts.updateChatDraft(a, { text: "older" });
    vi.spyOn(localStorage, "setItem").mockImplementation(() => {
      throw new DOMException("full", "QuotaExceededError");
    });
    drafts.updateChatDraft(a, { text: "newer" });
    expect(drafts.readChatDraft(a).text).toBe("newer");
    expect(localStorage.getItem(a)).toBeNull();
  });

  it("work in memory when storage is blocked", async () => {
    vi.stubGlobal("localStorage", undefined);
    const blocked = await load();
    blocked.updateChatDraft(a, { text: "still here" });
    expect(blocked.readChatDraft(a).text).toBe("still here");
  });
});

describe("queued follow-ups", () => {
  it("are kept per conversation and taken once, as they were queued", () => {
    drafts.setFollowUp(a, { ...followUp, mode: "plan", model: { modelId: "m" } });
    drafts.setFollowUp(b, { ...followUp, text: "for B" });
    expect(drafts.takeFollowUp(a)).toMatchObject({ text: "Add a footer", mode: "plan", model: { modelId: "m" } });
    expect(drafts.takeFollowUp(a)).toBeNull();
    expect(drafts.readChatDraft(b).followUp?.text).toBe("for B");
  });

  it("belong to the page load that queued them, until the user confirms", async () => {
    drafts.setFollowUp(a, followUp);
    expect(drafts.isOwnFollowUp(drafts.readChatDraft(a).followUp!)).toBe(true);

    const reloaded = await load();
    const restored = reloaded.readChatDraft(a).followUp!;
    expect(restored.text).toBe("Add a footer");
    expect(reloaded.isOwnFollowUp(restored)).toBe(false);
    reloaded.setFollowUp(a, restored);
    expect(reloaded.isOwnFollowUp(reloaded.readChatDraft(a).followUp!)).toBe(true);
  });
});

describe("two tabs", () => {
  /** What the browser does in this tab when another one writes. */
  const fromOtherTab = (key: string | null, value: string | null) => {
    if (key === null) localStorage.clear();
    else if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
    act(() => void window.dispatchEvent(new StorageEvent("storage", { key })));
  };

  it("show the same draft, and one tab taking the follow-up takes it from both", () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const host = document.createElement("div");
    const root = createRoot(host);
    const Probe = () => {
      const draft = drafts.useChatDraft(a);
      return createElement("p", null, `${draft.text}|${draft.followUp?.text ?? "none"}`);
    };
    act(() => root.render(createElement(Probe)));
    act(() => {
      drafts.updateChatDraft(a, { text: "here" });
      drafts.setFollowUp(a, followUp);
    });
    expect(host.textContent).toBe("here|Add a footer");

    // The other tab confirms the follow-up: this one stops owning it, so it is sent once.
    const { followUp: mine } = drafts.readChatDraft(a);
    fromOtherTab(a, JSON.stringify({ text: "there", followUp: { ...mine, owner: "other tab" } }));
    expect(host.textContent).toBe("there|Add a footer");
    expect(drafts.isOwnFollowUp(drafts.readChatDraft(a).followUp!)).toBe(false);

    fromOtherTab(a, null);
    expect(host.textContent).toBe("|none");
    act(() => drafts.updateChatDraft(a, { text: "again" }));
    fromOtherTab(null, null);
    expect(host.textContent).toBe("|none");
    act(() => root.unmount());
  });

  it("still hears another tab after the composer unmounts, and never adds a second listener", () => {
    const add = vi.spyOn(window, "addEventListener");
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const host = document.createElement("div");
    const root = createRoot(host);
    const Probe = () => {
      const draft = drafts.useChatDraft(a);
      return createElement("p", null, draft.followUp?.text ?? "none");
    };
    act(() => root.render(createElement(Probe)));
    act(() => drafts.setFollowUp(a, followUp));
    expect(host.textContent).toBe("Add a footer");
    act(() => root.unmount());

    fromOtherTab(a, JSON.stringify({ text: "" }));
    expect(drafts.readChatDraft(a).followUp).toBeUndefined();

    const again = createRoot(host);
    act(() => again.render(createElement(Probe)));
    expect(host.textContent).toBe("none");
    expect(add.mock.calls.filter(([type]) => type === "storage")).toHaveLength(0);
    act(() => again.unmount());
  });
});
