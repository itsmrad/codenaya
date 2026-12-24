import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  CHAT_DRAFT_SAVE_MS,
  chatDraftKey,
  clearAllChatDrafts,
  clearChatDraft,
  flushChatDrafts,
  keepChatDraftImages,
  loadChatDraft,
  saveChatDraftNow,
  scheduleChatDraft,
  setChatDraftIo,
  type ChatDraftIo,
} from "./chat-drafts";

const files = new Map<string, string>();
const blobs = new Set<string>();

const memoryIo = (): ChatDraftIo => ({
  read: async (key) => files.get(key) ?? null,
  write: async (key, value) => void files.set(key, value),
  remove: async (key) => void files.delete(key),
  clear: async () => {
    files.clear();
    blobs.clear();
  },
  exists: async (uri) => blobs.has(uri),
  keep: async (uri) => {
    blobs.add(uri);
    return uri;
  },
});

const a = chatDraftKey("project_a", "conversation_1");
const b = chatDraftKey("project_a", "conversation_2");
const fresh = chatDraftKey("project_a", undefined);

beforeEach(() => {
  files.clear();
  blobs.clear();
  setChatDraftIo(memoryIo());
  vi.useFakeTimers();
});

afterEach(() => {
  setChatDraftIo();
  vi.useRealTimers();
});

describe("chat drafts", () => {
  it("belong to one chat, and a new chat has its own", async () => {
    await saveChatDraftNow(a, { text: "for A", images: [] });
    await saveChatDraftNow(fresh, { text: "new chat", images: [] });
    expect((await loadChatDraft(b)).text).toBe("");
    expect((await loadChatDraft(a)).text).toBe("for A");
    expect((await loadChatDraft(fresh)).text).toBe("new chat");
  });

  it("survive a reload", async () => {
    blobs.add("file://kept.jpg");
    await saveChatDraftNow(a, {
      text: "make it blue",
      images: [{ uri: "file://kept.jpg", width: 10, height: 10, mimeType: "image/jpeg" }],
    });
    setChatDraftIo(memoryIo());
    expect(await loadChatDraft(a)).toMatchObject({
      text: "make it blue",
      images: [{ uri: "file://kept.jpg" }],
      missingImages: false,
    });
  });

  it("drop a picture whose file is gone, and keep the text", async () => {
    blobs.add("file://gone.jpg");
    await saveChatDraftNow(a, {
      text: "still here",
      images: [{ uri: "file://gone.jpg", width: 1, height: 1 }],
    });
    blobs.delete("file://gone.jpg");
    expect(await loadChatDraft(a)).toEqual({ text: "still here", images: [], missingImages: true });
    expect(JSON.parse(files.get(a)!).images).toEqual([]);
  });

  it("leave nothing once the draft is sent or emptied", async () => {
    await saveChatDraftNow(a, { text: "hi", images: [] });
    await clearChatDraft(a);
    expect(files.has(a)).toBe(false);
    await saveChatDraftNow(a, { text: "hi", images: [] });
    await saveChatDraftNow(a, { text: "", images: [] });
    expect(files.has(a)).toBe(false);
  });

  it("write at most a few times a second, and at once when flushed", async () => {
    scheduleChatDraft(a, { text: "h", images: [] });
    scheduleChatDraft(a, { text: "he", images: [] });
    scheduleChatDraft(a, { text: "hel", images: [] });
    expect(files.has(a)).toBe(false);
    await vi.advanceTimersByTimeAsync(CHAT_DRAFT_SAVE_MS);
    expect(JSON.parse(files.get(a)!).text).toBe("hel");

    scheduleChatDraft(a, { text: "hello", images: [] });
    await flushChatDrafts();
    expect(JSON.parse(files.get(a)!).text).toBe("hello");
  });

  it("clears every draft", async () => {
    await saveChatDraftNow(a, { text: "for A", images: [] });
    await saveChatDraftNow(b, { text: "for B", images: [] });
    await clearAllChatDrafts();
    expect(files.size).toBe(0);
    expect((await loadChatDraft(a)).text).toBe("");
  });

  it("reads damaged storage as empty", async () => {
    files.set(a, "{not json");
    expect(await loadChatDraft(a)).toEqual({ text: "", images: [], missingImages: false });
  });

  it("keeps a picture under the draft so the file can outlive the picker cache", async () => {
    const kept = await keepChatDraftImages(a, [{ uri: "file://picked.jpg", width: 2, height: 2 }]);
    expect(kept[0]?.uri).toBe("file://picked.jpg");
    expect(blobs.has("file://picked.jpg")).toBe(true);
  });
});
