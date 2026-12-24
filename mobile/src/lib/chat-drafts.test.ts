import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  CHAT_DRAFT_SAVE_MAX_MS,
  CHAT_DRAFT_SAVE_MS,
  adoptNewChatDraft,
  chatDraftKey,
  clearAllChatDrafts,
  dropChatDraftImage,
  flushChatDrafts,
  keepChatDraftImages,
  loadChatDraft,
  mergeSavedAndTyped,
  saveChatDraftNow,
  scheduleChatDraft,
  setChatDraftIo,
  syncChatDraftsAuth,
  type ChatDraftIo,
} from "./chat-drafts";
import { createDraftBox } from "./draft-box";

const files = new Map<string, string>();
const blobs = new Set<string>();
let owner: string | null = null;

const uriFor = (file: string) => `file://drafts/${file}`;

const memoryIo = (): ChatDraftIo => ({
  read: async (key) => files.get(key) ?? null,
  write: async (key, value) => void files.set(key, value),
  remove: async (key) => {
    const raw = files.get(key);
    files.delete(key);
    if (!raw) return;
    for (const image of (JSON.parse(raw) as { images?: { file: string }[] }).images ?? []) blobs.delete(uriFor(image.file));
  },
  removeJson: async (key) => void files.delete(key),
  clear: async () => {
    files.clear();
    blobs.clear();
    owner = null;
  },
  exists: async (uri) => blobs.has(uri),
  keep: async (uri) => {
    const file = uri.split("/").pop()!;
    const kept = uriFor(file);
    blobs.add(kept);
    return kept;
  },
  uriFor: async (file) => uriFor(file),
  drop: async (uri) => void blobs.delete(uri),
  readOwner: async () => owner,
  writeOwner: async (userId) => {
    owner = userId;
  },
});

const a = chatDraftKey("project_a", "conversation_1");
const b = chatDraftKey("project_a", "conversation_2");
const fresh = chatDraftKey("project_a", undefined);

beforeEach(() => {
  files.clear();
  blobs.clear();
  owner = null;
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

  it("survive a reload, storing picture file names rather than absolute paths", async () => {
    await saveChatDraftNow(a, {
      text: "make it blue",
      images: [{ uri: "file://picked/kept.jpg", width: 10, height: 10, mimeType: "image/jpeg" }],
    });
    const stored = JSON.parse(files.get(a)!);
    expect(stored.images).toEqual([expect.objectContaining({ file: "kept.jpg" })]);
    expect(JSON.stringify(stored)).not.toContain("file://");
    setChatDraftIo(memoryIo());
    blobs.add(uriFor("kept.jpg"));
    expect(await loadChatDraft(a)).toMatchObject({
      text: "make it blue",
      images: [{ uri: uriFor("kept.jpg") }],
      missingImages: false,
    });
  });

  it("rebuild a picture path from the file name after the app folder changes", async () => {
    files.set(
      a,
      JSON.stringify({
        text: "still here",
        images: [{ uri: "file:///old-container/chat-drafts/kept.jpg", width: 1, height: 1 }],
      }),
    );
    blobs.add(uriFor("kept.jpg"));
    expect(await loadChatDraft(a)).toMatchObject({
      text: "still here",
      images: [{ uri: uriFor("kept.jpg") }],
      missingImages: false,
    });
  });

  it("drop a picture whose file is gone, and keep the text", async () => {
    await saveChatDraftNow(a, {
      text: "still here",
      images: [{ uri: "file://gone.jpg", width: 1, height: 1 }],
    });
    blobs.delete(uriFor("gone.jpg"));
    expect(await loadChatDraft(a)).toEqual({ text: "still here", images: [], missingImages: true });
    expect(JSON.parse(files.get(a)!).images).toEqual([]);
  });

  it("leave nothing once the draft is emptied", async () => {
    await saveChatDraftNow(a, { text: "hi", images: [] });
    await saveChatDraftNow(a, { text: "", images: [] });
    expect(files.has(a)).toBe(false);
  });

  it("write after a short pause, at once when flushed, and during long typing", async () => {
    scheduleChatDraft(a, { text: "h", images: [] });
    scheduleChatDraft(a, { text: "he", images: [] });
    scheduleChatDraft(a, { text: "hel", images: [] });
    expect(files.has(a)).toBe(false);
    await vi.advanceTimersByTimeAsync(CHAT_DRAFT_SAVE_MS);
    expect(JSON.parse(files.get(a)!).text).toBe("hel");

    scheduleChatDraft(a, { text: "hello", images: [] });
    await flushChatDrafts();
    expect(JSON.parse(files.get(a)!).text).toBe("hello");

    files.delete(a);
    const started = Date.now();
    while (Date.now() - started < CHAT_DRAFT_SAVE_MAX_MS) {
      scheduleChatDraft(a, { text: `typed ${Date.now() - started}`, images: [] });
      await vi.advanceTimersByTimeAsync(100);
    }
    expect(files.has(a)).toBe(true);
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
    expect(kept[0]?.uri).toBe(uriFor("picked.jpg"));
    expect(blobs.has(uriFor("picked.jpg"))).toBe(true);
  });

  it("deletes a picture copy when it is removed from the box", async () => {
    const kept = await keepChatDraftImages(a, [{ uri: "file://picked.jpg", width: 2, height: 2 }]);
    await dropChatDraftImage(kept[0]!.uri);
    expect(blobs.has(kept[0]!.uri)).toBe(false);
  });

  it("puts the saved draft first, then text typed before the read ended", () => {
    expect(mergeSavedAndTyped({ text: "saved", images: [] }, { text: "typed", images: [] }).text).toBe("saved\ntyped");
    expect(mergeSavedAndTyped({ text: "", images: [] }, { text: "typed", images: [] }).text).toBe("typed");
    expect(mergeSavedAndTyped({ text: "saved", images: [] }, { text: "", images: [] }).text).toBe("saved");
  });

  it("moves a new-chat draft onto the conversation the first send created", async () => {
    await saveChatDraftNow(fresh, { text: "first message", images: [] });
    await adoptNewChatDraft("project_a", "conversation_1");
    expect((await loadChatDraft(a)).text).toBe("first message");
    expect((await loadChatDraft(fresh)).text).toBe("");
  });

  it("keeps a new-chat picture after the draft is adopted", async () => {
    const kept = await keepChatDraftImages(fresh, [{ uri: "file://picked.jpg", width: 2, height: 2 }]);
    await saveChatDraftNow(fresh, { text: "with picture", images: kept });
    await adoptNewChatDraft("project_a", "conversation_1");
    expect(blobs.has(kept[0]!.uri)).toBe(true);
    expect(await loadChatDraft(a)).toMatchObject({
      text: "with picture",
      images: [{ uri: kept[0]!.uri }],
      missingImages: false,
    });
  });

  it("merges a new-chat draft into a conversation that already has one", async () => {
    await saveChatDraftNow(a, { text: "already there", images: [] });
    await saveChatDraftNow(fresh, { text: "typed early", images: [] });
    await adoptNewChatDraft("project_a", "conversation_1");
    expect((await loadChatDraft(a)).text).toBe("already there\ntyped early");
    expect((await loadChatDraft(fresh)).text).toBe("");
  });
});

describe("the message box", () => {
  const picture = (name: string) => ({ uri: uriFor(`${name}.jpg`), width: 1, height: 1 });
  const type = (box: ReturnType<typeof createDraftBox>, text: string, images = box.get().images) =>
    box.change(() => ({ text, images }));
  /** What the box shows after its disk work, and what a restart would find for each chat. */
  const settled = async (box: ReturnType<typeof createDraftBox>) => {
    await box.flush();
    return box.get();
  };
  const stored = async (key: string) => {
    const { text, images } = await loadChatDraft(key);
    return { text, images: images.map((image) => image.uri) };
  };
  const openBox = async (key: string) => {
    const notice = vi.fn();
    const box = createDraftBox(notice);
    box.open(key);
    await settled(box);
    return { box, notice };
  };

  it("keeps both drafts and their pictures when switching to a chat with a draft, and back", async () => {
    await saveChatDraftNow(b, { text: "for B", images: [picture("b")] });
    const { box } = await openBox(a);
    type(box, "for A", [picture("a")]);
    box.open(b);
    expect(box.get()).toEqual({ text: "", images: [] });
    expect(await settled(box)).toMatchObject({ text: "for B", images: [picture("b")] });
    expect(await stored(a)).toEqual({ text: "for A", images: [picture("a").uri] });
    expect(await stored(b)).toEqual({ text: "for B", images: [picture("b").uri] });
    box.open(a);
    expect(await settled(box)).toMatchObject({ text: "for A", images: [picture("a")] });
    expect(await stored(b)).toEqual({ text: "for B", images: [picture("b").uri] });
  });

  it("does not delete a saved draft when the chat before it was empty", async () => {
    await saveChatDraftNow(b, { text: "for B", images: [picture("b")] });
    const { box } = await openBox(a);
    box.open(b);
    expect(await settled(box)).toMatchObject({ text: "for B", images: [picture("b")] });
    expect(await stored(b)).toEqual({ text: "for B", images: [picture("b").uri] });
  });

  it("does not carry text into an empty chat", async () => {
    const { box } = await openBox(a);
    type(box, "for A", [picture("a")]);
    box.open(b);
    expect(await settled(box)).toEqual({ text: "", images: [] });
    expect(files.has(b)).toBe(false);
    expect(await stored(a)).toEqual({ text: "for A", images: [picture("a").uri] });
  });

  it("survives switching again before the draft is read", async () => {
    const third = chatDraftKey("project_a", "conversation_3");
    await saveChatDraftNow(b, { text: "for B", images: [picture("b")] });
    await saveChatDraftNow(third, { text: "for C", images: [] });
    const { box } = await openBox(a);
    type(box, "for A");
    box.open(b);
    box.open(third);
    expect((await settled(box)).text).toBe("for C");
    box.open(b);
    box.open(a);
    expect((await settled(box)).text).toBe("for A");
    expect((await stored(a)).text).toBe("for A");
    expect(await stored(b)).toEqual({ text: "for B", images: [picture("b").uri] });
    expect((await stored(third)).text).toBe("for C");
  });

  it("adds text typed before the draft is read to that chat's draft", async () => {
    await saveChatDraftNow(b, { text: "for B", images: [] });
    const { box } = await openBox(a);
    box.open(b);
    type(box, "more");
    expect((await settled(box)).text).toBe("for B\nmore");
    box.open(a);
    box.open(b);
    type(box, "again");
    box.open(a);
    expect((await settled(box)).text).toBe("");
    expect((await stored(b)).text).toBe("for B\nmore\nagain");
    expect(files.has(a)).toBe(false);
  });

  it("keeps the first message of a new chat, with its pictures, when its conversation is created", async () => {
    const { box } = await openBox(fresh);
    type(box, "first", [picture("first")]);
    await settled(box);
    type(box, "first message");
    box.open(a);
    expect(box.get()).toEqual({ text: "first message", images: [picture("first")] });
    expect((await settled(box)).text).toBe("first message");
    // Saved at once: the send may fail, or the app may close.
    expect(await stored(a)).toEqual({ text: "first message", images: [picture("first").uri] });
    expect(files.has(fresh)).toBe(false);
  });

  it("moves a new chat's draft that was not read yet", async () => {
    await saveChatDraftNow(fresh, { text: "saved", images: [] });
    const box = createDraftBox(() => {});
    box.open(fresh);
    type(box, "typed");
    box.open(a);
    expect((await settled(box)).text).toBe("saved\ntyped");
    expect(files.has(fresh)).toBe(false);
  });

  it("saves when the box goes away, and can open again", async () => {
    const { box } = await openBox(a);
    type(box, "for A");
    box.open(undefined);
    box.open(a);
    expect((await settled(box)).text).toBe("for A");
  });

  it("is empty after a send, also for the conversation a new chat became", async () => {
    const { box } = await openBox(fresh);
    type(box, "hi", [picture("hi")]);
    box.open(a);
    await box.sent(fresh, { text: "hi", images: [picture("hi")] });
    expect(await settled(box)).toEqual({ text: "", images: [] });
    expect(files.size).toBe(0);
    expect(blobs.size).toBe(0);
  });

  it("clears the chat that sent after a switch, and leaves the open one", async () => {
    const { box } = await openBox(a);
    type(box, "sent");
    box.open(b);
    type(box, "for B");
    await box.sent(a, { text: "sent", images: [] });
    expect((await settled(box)).text).toBe("for B");
    expect(files.has(a)).toBe(false);
    expect((await stored(b)).text).toBe("for B");
  });

  it("keeps what was typed and attached while the message was being sent", async () => {
    const { box } = await openBox(a);
    type(box, "first", [picture("first")]);
    const message = box.get();
    type(box, "first and then this", [picture("first"), picture("next")]);
    await box.sent(a, message);
    expect(await settled(box)).toEqual({ text: "and then this", images: [picture("next")] });
    expect(await stored(a)).toEqual({ text: "and then this", images: [picture("next").uri] });
    expect(blobs.has(picture("first").uri)).toBe(false);
  });

  it("keeps text that replaced the message while it was being sent", async () => {
    const { box } = await openBox(a);
    type(box, "first");
    const message = box.get();
    type(box, "something else");
    await box.sent(a, message);
    expect((await settled(box)).text).toBe("something else");
  });

  it("keeps text added before switching away from the chat that is sending", async () => {
    const { box } = await openBox(a);
    type(box, "first");
    const message = box.get();
    type(box, "first, more");
    box.open(b);
    await box.sent(a, message);
    box.open(a);
    expect((await settled(box)).text).toBe(", more");
  });

  it("says when a saved picture is gone, and empties on sign-out", async () => {
    await saveChatDraftNow(a, { text: "look", images: [picture("a")] });
    blobs.clear();
    const { box, notice } = await openBox(a);
    expect(notice).toHaveBeenLastCalledWith("Add the picture again.");
    box.reset();
    expect(await settled(box)).toEqual({ text: "", images: [] });
  });
});

describe("draft sign-out", () => {
  it("does not clear while Clerk is still loading", async () => {
    await saveChatDraftNow(a, { text: "keep", images: [] });
    await syncChatDraftsAuth({ isLoaded: false, isSignedIn: false, userId: null });
    expect((await loadChatDraft(a)).text).toBe("keep");
  });

  it("does not clear when Clerk has not said the person is signed out", async () => {
    await saveChatDraftNow(a, { text: "keep", images: [] });
    await syncChatDraftsAuth({ isLoaded: true, isSignedIn: undefined, userId: null });
    expect((await loadChatDraft(a)).text).toBe("keep");
  });

  it("clears when Clerk says the person is signed out", async () => {
    await saveChatDraftNow(a, { text: "gone", images: [] });
    await syncChatDraftsAuth({ isLoaded: true, isSignedIn: true, userId: "user_a" });
    await syncChatDraftsAuth({ isLoaded: true, isSignedIn: false, userId: null });
    expect((await loadChatDraft(a)).text).toBe("");
  });

  it("clears when a different user signs in, and keeps drafts for the same user", async () => {
    await syncChatDraftsAuth({ isLoaded: true, isSignedIn: true, userId: "user_a" });
    await saveChatDraftNow(a, { text: "keep", images: [] });
    await syncChatDraftsAuth({ isLoaded: true, isSignedIn: true, userId: "user_a" });
    expect((await loadChatDraft(a)).text).toBe("keep");
    await syncChatDraftsAuth({ isLoaded: true, isSignedIn: true, userId: "user_b" });
    expect((await loadChatDraft(a)).text).toBe("");
  });
});
