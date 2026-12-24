// @vitest-environment happy-dom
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

const PREFIX = "codenaya:chat-draft:";

beforeEach(() => {
  vi.resetModules();
  vi.stubGlobal("localStorage", new FakeStorage());
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe("clearAllChatDrafts", () => {
  it("clears saved drafts when chat-drafts was never loaded, and leaves other keys", async () => {
    localStorage.setItem(`${PREFIX}p:c`, JSON.stringify({ text: "keep me?" }));
    localStorage.setItem("other", "keep");
    const { clearAllChatDrafts } = await import("./clear-chat-drafts");
    clearAllChatDrafts();
    expect(localStorage.getItem(`${PREFIX}p:c`)).toBeNull();
    expect(localStorage.getItem("other")).toBe("keep");
  });

  it("clears the in-memory drafts when chat-drafts was loaded", async () => {
    const drafts = await import("./chat-drafts");
    const { clearAllChatDrafts } = await import("./clear-chat-drafts");
    const key = drafts.chatDraftKey("p", "c");
    drafts.updateChatDraft(key, { text: "in memory" });
    expect(drafts.readChatDraft(key).text).toBe("in memory");
    clearAllChatDrafts();
    expect(drafts.readChatDraft(key).text).toBe("");
    expect(localStorage.getItem(key)).toBeNull();
  });
});
