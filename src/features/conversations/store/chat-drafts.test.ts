// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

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

  it("survive a reload, with code, elements and which images it had", async () => {
    drafts.setActiveChatDraft(a);
    drafts.updateChatDraft(a, { text: "make it blue", imageIds: ["i1", "i2"] });
    drafts.addChatContext(context);
    drafts.addChatElement(element);

    const restored = (await load()).readChatDraft(a);
    expect(restored).toMatchObject({ text: "make it blue", contexts: [context], elements: [element], imageIds: ["i1", "i2"] });
  });

  it("leave nothing in storage once empty", () => {
    drafts.updateChatDraft(a, { text: "hi" });
    drafts.updateChatDraft(a, { text: "" });
    expect(localStorage.length).toBe(0);
  });

  it("move into the first conversation, after anything already there", () => {
    const fresh = drafts.chatDraftKey("project_a", null);
    drafts.updateChatDraft(fresh, { text: "typed early", imageIds: ["i1"] });
    drafts.updateChatDraft(a, { text: "saved" });
    drafts.adoptNewChatDraft("project_a", "conversation_1");
    expect(drafts.readChatDraft(a)).toMatchObject({ text: "saved\ntyped early", imageIds: ["i1"] });
    expect(drafts.readChatDraft(fresh).text).toBe("");
    // Nothing left to move, so a second call changes nothing.
    drafts.adoptNewChatDraft("project_a", "conversation_1");
    expect(drafts.readChatDraft(a).text).toBe("saved\ntyped early");
  });

  it("get an unsent message back before what was typed since", () => {
    drafts.updateChatDraft(a, { text: "next thought" });
    drafts.restoreChatDraft(a, { text: "not sent", contexts: [{ ...context, id: "c" }], elements: [], imageIds: [] });
    expect(drafts.readChatDraft(a)).toMatchObject({ text: "not sent\nnext thought", contexts: [context] });
  });

  it("take notes on elements as text the user can still change", () => {
    drafts.setActiveChatDraft(a);
    drafts.updateChatDraft(a, { text: "For the home page:" });
    expect(drafts.addChatNote({ ...element, tag: "button", text: "Save" }, "more space here")).toBe(true);
    expect(drafts.addChatNote({ ...element, tag: "h1", text: "" }, "shorter")).toBe(true);
    expect(drafts.readChatDraft(a)).toMatchObject({
      text: 'For the home page:\nNote on <button> "Save": more space here\nNote on <h1>: shorter',
      elements: [{ tag: "button" }, { tag: "h1" }],
    });
  });

  it("take at most the elements a message may have", () => {
    drafts.setActiveChatDraft(a);
    expect([1, 2, 3, 4, 5, 6].map(() => Boolean(drafts.addChatElement(element)))).toEqual([true, true, true, true, true, false]);
    expect(drafts.addChatNote(element, "bigger")).toBe(false);
    expect(drafts.readChatDraft(a).text).toBe("");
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
    expect((await load()).readChatDraft(a)).toEqual({ ...drafts.EMPTY_DRAFT, text: "kept" });
  });

  it("put a message queued before the queue moved to the server back in the box", async () => {
    localStorage.setItem(a, JSON.stringify({ text: "typed", followUp: { text: "Add a footer", afterMessageId: "run", owner: "o" } }));
    expect((await load()).readChatDraft(a)).toEqual({ ...drafts.EMPTY_DRAFT, text: "typed\nAdd a footer" });
  });

  it("never hold a secret the credential guard refuses", async () => {
    drafts.updateChatDraft(a, { text: "use this key" });
    drafts.updateChatDraft(a, { text: `use ${secret}` });
    expect(drafts.readChatDraft(a).text).toContain(secret);
    expect(localStorage.getItem(a)).toBeNull();

    drafts.updateChatDraft(a, { text: "clean", contexts: [{ ...context, id: "c", content: `key = "${secret}"` }] });
    expect(localStorage.getItem(a)).toBeNull();

    drafts.updateChatDraft(a, { contexts: [] });
    expect((await load()).readChatDraft(a).text).toBe("clean");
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

describe("two tabs", () => {
  /** What the browser does in this tab when another one writes. */
  const fromOtherTab = (key: string | null, value: string | null) => {
    if (key === null) localStorage.clear();
    else if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
    act(() => void window.dispatchEvent(new StorageEvent("storage", { key })));
  };

  it("show the same draft, and one tab clearing it clears it in both", () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const host = document.createElement("div");
    const root = createRoot(host);
    const Probe = () => {
      const draft = drafts.useChatDraft(a);
      return createElement("p", null, draft.text || "none");
    };
    act(() => root.render(createElement(Probe)));
    act(() => drafts.updateChatDraft(a, { text: "here" }));
    expect(host.textContent).toBe("here");
    fromOtherTab(a, JSON.stringify({ text: "there" }));
    expect(host.textContent).toBe("there");
    fromOtherTab(a, null);
    expect(host.textContent).toBe("none");
    act(() => drafts.updateChatDraft(a, { text: "again" }));
    fromOtherTab(null, null);
    expect(host.textContent).toBe("none");
    act(() => root.unmount());
  });

  it("still hears another tab after the composer unmounts, and never adds a second listener", () => {
    const add = vi.spyOn(window, "addEventListener");
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const host = document.createElement("div");
    const root = createRoot(host);
    const Probe = () => {
      const draft = drafts.useChatDraft(a);
      return createElement("p", null, draft.text || "none");
    };
    act(() => root.render(createElement(Probe)));
    act(() => drafts.updateChatDraft(a, { text: "Add a footer" }));
    expect(host.textContent).toBe("Add a footer");
    act(() => root.unmount());

    fromOtherTab(a, JSON.stringify({ text: "" }));
    expect(drafts.readChatDraft(a).text).toBe("");

    const again = createRoot(host);
    act(() => again.render(createElement(Probe)));
    expect(host.textContent).toBe("none");
    expect(add.mock.calls.filter(([type]) => type === "storage")).toHaveLength(0);
    act(() => again.unmount());
  });
});
