// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { PromptInputFile } from "@/components/ai-elements/prompt-input";
import { createFakeIndexedDb } from "./fake-indexed-db";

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

type Images = ReturnType<typeof import("./draft-images").useDraftImages>;
const MB = 1024 * 1024;
const DAY = 24 * 60 * 60 * 1000;
const roots: Root[] = [];
let database: ReturnType<typeof createFakeIndexedDb>;

const settle = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 0))));

/** The app in a tab that was just opened or reloaded: storage stays, memory goes. */
const openTab = async () => {
  vi.resetModules();
  const [drafts, images, { clearAllChatDrafts }] = [
    await import("./chat-drafts"),
    await import("./draft-images"),
    await import("./clear-chat-drafts"),
  ];
  const root = createRoot(document.createElement("div"));
  roots.push(root);
  let shown!: Images;
  const Probe = ({ draftKey }: { draftKey: string }) => {
    shown = images.useDraftImages(draftKey);
    return null;
  };
  return {
    ...drafts,
    ...images,
    clearAllChatDrafts,
    show: async (draftKey: string) => {
      await act(async () => root.render(createElement(Probe, { draftKey })));
      await settle();
    },
    shown: () => shown,
    names: () => shown.files.map(({ filename }) => filename),
    attach: async (...files: PromptInputFile[]) => {
      await act(async () => shown.setFiles((previous) => [...previous, ...files]));
      await settle();
    },
    /** As the chat panel does: out of the draft at submit, and forgotten once it is sent. */
    take: async (draftKey: string) => {
      const ids = images.leavingDraftImages(draftKey, shown.files);
      await act(async () =>
        drafts.updateChatDraft(draftKey, {
          imageIds: drafts.readChatDraft(draftKey).imageIds.filter((id) => !ids.includes(id)),
        }),
      );
      return ids;
    },
  };
};
type Tab = Awaited<ReturnType<typeof openTab>>;

const picture = (id: string, file = new File([id], `${id}.png`, { type: "image/png" })): PromptInputFile => ({
  id, type: "file", url: `blob:${id}`, mediaType: file.type, filename: file.name, file,
});
const sized = (id: string, bytes: number) => {
  const file = new File([id], `${id}.png`, { type: "image/png" });
  Object.defineProperty(file, "size", { value: bytes });
  return picture(id, file);
};
/** What the browser tells the other tabs when one writes. */
const tellOtherTabs = async (key: string) => {
  await act(async () => void window.dispatchEvent(new StorageEvent("storage", { key })));
  await settle();
};

let tab: Tab;
let a: string;
let b: string;

beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("localStorage", new FakeStorage());
  database = createFakeIndexedDb();
  vi.stubGlobal("indexedDB", database);
  tab = await openTab();
  a = tab.chatDraftKey("p", "a");
  b = tab.chatDraftKey("p", "b");
  await tab.show(a);
});
afterEach(async () => {
  await act(async () => roots.splice(0).forEach((root) => root.unmount()));
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("after a reload", () => {
  it("a draft has its pictures again, in order, next to its text", async () => {
    tab.updateChatDraft(a, { text: "like this" });
    await tab.attach(picture("one"), picture("two"));

    const reloaded = await openTab();
    await reloaded.show(a);
    expect(reloaded.readChatDraft(a).text).toBe("like this");
    expect(reloaded.names()).toEqual(["one.png", "two.png"]);
    expect(reloaded.shown().files[0]).toMatchObject({ mediaType: "image/png", url: expect.stringMatching(/^blob:/) });
    expect(reloaded.shown()).toMatchObject({ lost: 0, loading: false });
  });

  it("another chat doesn't have them", async () => {
    await tab.attach(picture("one"));
    const reloaded = await openTab();
    await reloaded.show(b);
    expect(reloaded.shown()).toMatchObject({ files: [], lost: 0 });
  });

  it("a converted photo comes back as the JPEG, with nothing left to prepare", async () => {
    const original = new File(["heic, with a location"], "IMG_1.heic", { type: "image/heic" });
    const jpeg = new File(["jpeg"], "IMG_1.heic", { type: "image/jpeg" });
    await tab.attach({ ...picture("photo", original), url: "", prepare: async () => jpeg });
    expect(database.ids()).toEqual([]);
    await act(async () => tab.shown().setFiles(() => [picture("photo", jpeg)]));
    await settle();

    const reloaded = await openTab();
    await reloaded.show(a);
    expect(reloaded.shown().files[0].file).toBe(jpeg);
    expect(reloaded.shown().files[0]).toMatchObject({ mediaType: "image/jpeg", filename: "IMG_1.heic" });
    expect(reloaded.shown().files[0].prepare).toBeUndefined();
  });

  it("a photo that was still being prepared is reported as lost", async () => {
    await tab.attach({ ...picture("photo"), url: "", prepare: () => new Promise(() => {}) }, picture("done"));
    const reloaded = await openTab();
    await reloaded.show(a);
    expect(reloaded.names()).toEqual(["done.png"]);
    expect(reloaded.shown()).toMatchObject({ lost: 1, loading: false });
    // Attaching it again answers the note.
    await reloaded.attach(picture("again"));
    expect(reloaded.names()).toEqual(["done.png", "again.png"]);
    expect(reloaded.shown().lost).toBe(0);
  });

  it("a draft from before pictures were saved still says how many it lost", async () => {
    localStorage.setItem(a, JSON.stringify({ text: "old", imageCount: 2, savedAt: Date.now() }));
    const reloaded = await openTab();
    await reloaded.show(a);
    expect(reloaded.shown()).toMatchObject({ files: [], lost: 2 });
  });
});

describe("what leaves a draft", () => {
  it("a removed picture is deleted and stays away", async () => {
    await tab.attach(picture("one"), picture("two"));
    await act(async () => tab.shown().setFiles((files) => files.filter(({ id }) => id !== "one")));
    await settle();
    expect(database.ids()).toEqual(["two"]);
    const reloaded = await openTab();
    await reloaded.show(a);
    expect(reloaded.names()).toEqual(["two.png"]);
    expect(reloaded.shown().lost).toBe(0);
  });

  it("a sent picture is deleted, and one attached since stays", async () => {
    await tab.attach(picture("sent"));
    const ids = await tab.take(a);
    expect(tab.shown()).toMatchObject({ files: [], lost: 0, loading: false });
    await tab.attach(picture("next"));
    await act(async () => tab.forgetDraftImages(ids));
    await settle();
    expect(tab.names()).toEqual(["next.png"]);
    expect(database.ids()).toEqual(["next"]);
  });

  it("a message sent without the pictures in the box leaves them there, but not the lost ones", async () => {
    await tab.attach(picture("one"));
    await act(async () => tab.updateChatDraft(a, { imageIds: ["gone", "one"] }));
    await settle();
    expect(tab.shown().lost).toBe(1);
    expect(tab.leavingDraftImages(a, [])).toEqual(["gone"]);
  });

  it("a picture whose tab closed during the send does not come back, and is deleted", async () => {
    await tab.attach(picture("sent"));
    await tab.take(a);
    const reloaded = await openTab();
    await reloaded.show(a);
    expect(reloaded.shown()).toMatchObject({ files: [], lost: 0 });
    expect(database.ids()).toEqual([]);
  });

  it("a refused message gets its pictures back, before new ones, and after a reload too", async () => {
    await tab.attach(picture("refused"));
    const ids = await tab.take(a);
    await tab.attach(picture("new"));
    await act(async () => tab.restoreChatDraft(a, { ...tab.EMPTY_DRAFT, imageIds: ids }));
    expect(tab.names()).toEqual(["refused.png", "new.png"]);
    const reloaded = await openTab();
    await reloaded.show(a);
    expect(reloaded.names()).toEqual(["refused.png", "new.png"]);
  });

  it("the pictures of a new chat move to it once it exists", async () => {
    const fresh = tab.chatDraftKey("p", null);
    await tab.show(fresh);
    await tab.attach(picture("first"));
    await act(async () => tab.adoptNewChatDraft("p", "b"));
    expect(tab.shown().files).toEqual([]);
    const reloaded = await openTab();
    await reloaded.show(b);
    expect(reloaded.names()).toEqual(["first.png"]);
    await reloaded.show(fresh);
    expect(reloaded.shown()).toMatchObject({ files: [], lost: 0 });
  });
});

describe("two tabs with the same chat", () => {
  it("show the same pictures, until one sends or removes them", async () => {
    const other = await openTab();
    await other.show(a);
    await tab.attach(picture("one"), picture("two"));
    await tellOtherTabs(a);
    expect(other.names()).toEqual(["one.png", "two.png"]);

    await act(async () => tab.forgetDraftImages(await tab.take(a)));
    await tellOtherTabs(a);
    expect(other.shown()).toMatchObject({ files: [], lost: 0, loading: false });
    expect(database.ids()).toEqual([]);
  });

  it("find a picture the other tab was still saving", async () => {
    const other = await openTab();
    await other.show(a);
    await act(async () => tab.updateChatDraft(a, { imageIds: ["slow"] }));
    await tellOtherTabs(a);
    expect(other.shown().lost).toBe(1);
    database.seed({ id: "slow", file: picture("slow").file!, savedAt: Date.now() });
    await tellOtherTabs(a);
    expect(other.names()).toEqual(["slow.png"]);
    expect(other.shown().lost).toBe(0);
  });

  it("a saved picture is announced to the other tab by writing the draft again", async () => {
    const write = vi.spyOn(localStorage, "setItem");
    await act(async () => tab.shown().setFiles(() => [picture("one")]));
    await settle();
    expect(database.ids()).toEqual(["one"]);
    expect(write).toHaveBeenCalledTimes(2);
    expect(write).toHaveBeenLastCalledWith(a, expect.stringContaining('"one"'));
  });
});

describe("sign-out", () => {
  it("deletes every picture, in memory and in the browser", async () => {
    const revoke = vi.spyOn(URL, "revokeObjectURL");
    await tab.attach(picture("one"));
    await tab.show(b);
    await tab.attach(picture("two"));
    await act(async () => tab.clearAllChatDrafts());
    await settle();
    expect(tab.shown().files).toEqual([]);
    expect(database.ids()).toEqual([]);
    expect(revoke.mock.calls.flat()).toEqual(expect.arrayContaining(["blob:one", "blob:two"]));
  });

  it("works when the pictures were never loaded on this page", async () => {
    await tab.attach(picture("one"));
    vi.resetModules();
    (await import("./clear-chat-drafts")).clearAllChatDrafts();
    await settle();
    expect(database.ids()).toEqual([]);
  });

  it("shows the next user nothing even if the browser could not delete them, and tries again", async () => {
    await tab.attach(picture("one"));
    database.deleteDatabase = () => {
      throw new Error("blocked");
    };
    await act(async () => tab.clearAllChatDrafts());
    const nextUser = await openTab();
    await nextUser.show(a);
    expect(nextUser.shown()).toMatchObject({ files: [], lost: 0 });
    expect(database.ids()).toEqual([]);
  });

  it("drops pictures that are being read back or saved at that moment", async () => {
    await tab.attach(picture("one"));
    const reloaded = await openTab();
    await reloaded.show(b);
    const createUrl = vi.spyOn(URL, "createObjectURL");
    database.held = true;
    await reloaded.attach(picture("saving"));
    await reloaded.show(a);
    expect(reloaded.shown().loading).toBe(true);
    await act(async () => reloaded.clearAllChatDrafts());
    database.release();
    await settle();
    expect(createUrl).not.toHaveBeenCalled();
    expect(reloaded.shown()).toMatchObject({ files: [], lost: 0 });
    expect(database.ids()).toEqual([]);
  });
});

describe("limits", () => {
  it("deletes a picture after 30 days, and the draft says so", async () => {
    await tab.attach(picture("old"), picture("new"));
    database.patch("old", { savedAt: Date.now() - 31 * DAY });
    const reloaded = await openTab();
    await reloaded.show(a);
    expect(reloaded.names()).toEqual(["new.png"]);
    expect(reloaded.shown().lost).toBe(1);
    expect(database.ids()).toEqual(["new"]);
  });

  it("deletes the oldest pictures over 50 MB in total", async () => {
    await tab.attach(sized("oldest", 20 * MB));
    database.patch("oldest", { savedAt: Date.now() - 2 * DAY });
    await tab.show(b);
    await tab.attach(sized("older", 20 * MB));
    database.patch("older", { savedAt: Date.now() - DAY });
    expect(database.ids()).toEqual(["oldest", "older"]);
    await tab.attach(sized("new", 20 * MB));
    expect(database.ids()).toEqual(["older", "new"]);
  });
});

describe("without storage for pictures", () => {
  it.each([
    ["no IndexedDB", () => vi.stubGlobal("indexedDB", undefined)],
    ["a full disk", () => void (database.full = true)],
  ])("%s: they last until a reload, and the text longer", async (_case, breakIt) => {
    breakIt();
    tab.updateChatDraft(a, { text: "like this" });
    await tab.attach(picture("one"));
    await tab.show(b);
    await tab.show(a);
    expect(tab.names()).toEqual(["one.png"]);

    const reloaded = await openTab();
    await reloaded.show(a);
    expect(reloaded.readChatDraft(a).text).toBe("like this");
    expect(reloaded.shown()).toMatchObject({ files: [], lost: 1, loading: false });
    await act(async () => reloaded.clearAllChatDrafts());
    expect(reloaded.shown().lost).toBe(0);
  });

  it("stops waiting for a browser that never answers", async () => {
    await tab.attach(picture("one"));
    const reloaded = await openTab();
    database.held = true;
    await reloaded.show(a);
    expect(reloaded.shown()).toMatchObject({ lost: 0, loading: true });
    await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 3050))));
    expect(reloaded.shown()).toMatchObject({ lost: 1, loading: false });
  });
});

describe("the pictures of a first prompt, kept across sign-in", () => {
  const START = "codenaya:chat-draft:start:new";
  const file = (name: string) => new File([name], `${name}.png`, { type: "image/png" });

  it("are there on the next page, in place of any from before", async () => {
    expect(await tab.keepDraftImages(START, [file("old")])).toBe(true);
    expect(await tab.keepDraftImages(START, [file("one"), file("two")])).toBe(true);
    await settle();
    expect(database.ids()).toHaveLength(2);
    const { files, lost } = await (await openTab()).loadDraftImages(START);
    expect(files.map(({ filename }) => filename)).toEqual(["one.png", "two.png"]);
    expect(lost).toBe(false);
  });

  it("are deleted after an hour, by the next page that looks", async () => {
    await tab.keepDraftImages(START, [file("one")]);
    vi.spyOn(Date, "now").mockReturnValue(Date.now() + 61 * 60 * 1000);
    expect((await (await openTab()).loadDraftImages(START)).files).toEqual([]);
    await settle();
    expect(database.ids()).toEqual([]);
  });

  it("are deleted once used", async () => {
    await tab.keepDraftImages(START, [file("one")]);
    const next = await openTab();
    next.dropDraftImages(START, (await next.loadDraftImages(START)).files);
    await settle();
    expect(database.ids()).toEqual([]);
    expect(localStorage.getItem(START)).toBeNull();
  });

  it("are refused, all of them, by a browser that can't keep them", async () => {
    vi.stubGlobal("indexedDB", undefined);
    expect(await tab.keepDraftImages(START, [file("one")])).toBe(false);
    expect(localStorage.getItem(START)).toBeNull();
    vi.stubGlobal("indexedDB", database);
    vi.spyOn(localStorage, "setItem").mockImplementation(() => { throw new Error("full"); });
    expect(await tab.keepDraftImages(START, [file("one")])).toBe(false);
    await settle();
    expect(database.ids()).toEqual([]);
  });
});
