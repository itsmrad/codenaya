import { useCallback, useEffect, useMemo, useSyncExternalStore } from "react";

import type { PromptInputFile } from "@/components/ai-elements/prompt-input";

import {
  DRAFT_MAX_AGE_MS,
  chatDraftEpoch,
  readChatDraft,
  savedDraftImageIds,
  updateChatDraft,
  useChatDraft,
} from "./chat-drafts";
import { DRAFT_IMAGES_DB, onClearChatDrafts } from "./clear-chat-drafts";

/**
 * The pictures of chat drafts. A draft lists the ids of its pictures, and only
 * those are ever shown: moving, sending or clearing a draft is a change of that
 * list. The files are in memory here and, for a reload, in this browser's
 * IndexedDB. Without it (private window, full disk) they last until a reload.
 */

/** For all drafts together; the oldest pictures go first. */
export const MAX_SAVED_BYTES = 50 * 1024 * 1024;
/** A browser that doesn't answer must not keep Send off. */
const LOAD_TIMEOUT_MS = 3000;
const STORE = "images";

interface SavedImage {
  id: string;
  file: File;
  savedAt: number;
}

/** One transaction: reads what is saved, lets `change` change it, and gives what it read. Null when it failed. */
const transact = async (
  change: (store: IDBObjectStore, saved: SavedImage[]) => void,
): Promise<SavedImage[] | null> => {
  let db: IDBDatabase | undefined;
  try {
    const opened = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(DRAFT_IMAGES_DB, 1);
      request.onupgradeneeded = () => request.result.createObjectStore(STORE, { keyPath: "id" });
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    db = opened;
    return await new Promise<SavedImage[]>((resolve, reject) => {
      const transaction = opened.transaction(STORE, "readwrite");
      const store = transaction.objectStore(STORE);
      const all: IDBRequest<SavedImage[]> = store.getAll();
      all.onsuccess = () => change(store, all.result);
      transaction.oncomplete = () => resolve(all.result);
      transaction.onabort = () => reject(transaction.error);
    });
  } catch {
    return null;
  } finally {
    // Not kept open: sign-out deletes the database, which waits for that.
    db?.close();
  }
};

let state: {
  images: ReadonlyMap<string, PromptInputFile>;
  /** Looked for and not found. */
  missing: ReadonlySet<string>;
} = { images: new Map(), missing: new Set() };
const listeners = new Set<() => void>();
const setState = (next: Partial<typeof state>) => {
  state = { ...state, ...next };
  listeners.forEach((listener) => listener());
};
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};
const isLost = (id: string) => !state.images.has(id) && state.missing.has(id);

const save = async (draftKey: string, id: string, file: File) => {
  const saved = await transact((store, others) => {
    store.put({ id, file, savedAt: Date.now() } satisfies SavedImage);
    let total = file.size;
    for (const other of others.filter((image) => image.id !== id).sort((a, b) => b.savedAt - a.savedAt)) {
      total += other.file.size;
      if (total > MAX_SAVED_BYTES) store.delete(other.id);
    }
  });
  // Written again, so another tab with this chat looks for the picture now that it is there.
  if (saved && readChatDraft(draftKey).imageIds.includes(id)) updateChatDraft(draftKey, {});
};

/** Deletes pictures that left their draft for good: sent, or removed. */
export const forgetDraftImages = (ids: string[]) => {
  if (!ids.length) return;
  const images = new Map(state.images);
  for (const id of ids) {
    const url = images.get(id)?.url;
    if (url) URL.revokeObjectURL(url);
    images.delete(id);
  }
  setState({ images });
  void transact((store) => ids.forEach((id) => store.delete(id)));
};

const setDraftImages = (draftKey: string, update: (previous: PromptInputFile[]) => PromptInputFile[]) => {
  const { imageIds } = readChatDraft(draftKey);
  const before = imageIds.flatMap((id) => state.images.get(id) ?? []);
  const after = update(before);
  const removed = before.map(({ id }) => id).filter((id) => !after.some((image) => image.id === id));
  const changed = after.filter((image) => state.images.get(image.id) !== image);
  if (!removed.length && !changed.length) return;

  setState({ images: new Map([...state.images, ...changed.map((image) => [image.id, image] as const)]) });
  // Those not read back yet stay; attaching or removing one ends the note about lost ones.
  const loading = imageIds.filter((id) => !state.images.has(id) && !isLost(id));
  updateChatDraft(draftKey, { imageIds: [...loading, ...after.map(({ id }) => id)] });
  for (const { id, file, prepare } of changed) if (file && !prepare) void save(draftKey, id, file);
  forgetDraftImages(removed);
};

/** The pictures that leave a draft with a message: those sent, and lost ones. Others are still in the box. */
export const leavingDraftImages = (draftKey: string, sent: { id?: string }[]) =>
  readChatDraft(draftKey).imageIds.filter((id) => isLost(id) || sent.some((file) => file.id === id));

/** Takes a sent message's pictures out of its draft, and deletes them. */
export const dropDraftImages = (draftKey: string, sent: { id?: string }[]) => {
  const leaving = leavingDraftImages(draftKey, sent);
  updateChatDraft(draftKey, { imageIds: readChatDraft(draftKey).imageIds.filter((id) => !leaving.includes(id)) });
  forgetDraftImages(leaving);
};

/**
 * Makes `files` a draft's only pictures, for the next page to read. False when
 * this browser can't keep them; then it has none of them.
 */
export const keepDraftImages = async (draftKey: string, files: File[]) => {
  const before = readChatDraft(draftKey).imageIds;
  updateChatDraft(draftKey, { imageIds: [] });
  forgetDraftImages(before);
  if (!files.length) return true;

  const images = files.map((file): SavedImage => ({ id: crypto.randomUUID(), file, savedAt: Date.now() }));
  const ids = images.map(({ id }) => id);
  const saved = await transact((store) => images.forEach((image) => store.put(image)));
  if (saved) updateChatDraft(draftKey, { imageIds: ids });
  // The list goes to localStorage, which can refuse it on its own.
  if (saved && ids.every((id) => savedDraftImageIds().has(id))) return true;
  updateChatDraft(draftKey, { imageIds: [] });
  forgetDraftImages(ids);
  return false;
};

let swept = false;
/** Once per page: deletes pictures that are too old or that no saved draft has, such as after a closed tab. */
const sweep = () => {
  if (swept) return;
  swept = true;
  void transact((store, saved) => {
    const wanted = savedDraftImageIds();
    for (const { id, savedAt } of saved) {
      if (!wanted.has(id) || Date.now() - savedAt > DRAFT_MAX_AGE_MS) store.delete(id);
    }
  });
};

const load = async (imageIds: string[]) => {
  // Before the read below, which then can't find an old one.
  sweep();
  const ids = imageIds.filter((id) => !state.images.has(id));
  if (!ids.length) return;
  const epoch = chatDraftEpoch();
  const giveUp = () => setState({ missing: new Set([...state.missing, ...ids]) });
  const timer = setTimeout(giveUp, LOAD_TIMEOUT_MS);
  const saved = await transact(() => {});
  clearTimeout(timer);
  if (chatDraftEpoch() !== epoch) return;
  const images = new Map(state.images);
  for (const { id, file } of saved ?? []) {
    if (!ids.includes(id) || images.has(id)) continue;
    // Already prepared when it was attached, so it goes straight in.
    images.set(id, { id, type: "file", url: URL.createObjectURL(file), mediaType: file.type, filename: file.name, file });
  }
  setState({ images });
  giveUp();
};

/** A draft's pictures outside a component, read back first if this page hasn't yet. */
export const loadDraftImages = async (draftKey: string) => {
  const { imageIds } = readChatDraft(draftKey);
  await load(imageIds);
  return { files: imageIds.flatMap((id) => state.images.get(id) ?? []), lost: imageIds.some(isLost) };
};

onClearChatDrafts(() => {
  for (const { url } of state.images.values()) if (url) URL.revokeObjectURL(url);
  setState({ images: new Map(), missing: new Set() });
});

/** A draft's pictures, for PromptInput to show and change. */
export const useDraftImages = (draftKey: string) => {
  const { imageIds } = useChatDraft(draftKey);
  const { images } = useSyncExternalStore(subscribe, () => state, () => state);
  useEffect(() => void load(imageIds), [imageIds]);
  const files = useMemo(() => imageIds.flatMap((id) => images.get(id) ?? []), [imageIds, images]);
  const setFiles = useCallback(
    (update: (previous: PromptInputFile[]) => PromptInputFile[]) => setDraftImages(draftKey, update),
    [draftKey],
  );
  const lost = imageIds.filter(isLost).length;
  return {
    files,
    setFiles,
    /** How many the saved draft had that this browser no longer has. */
    lost,
    /** Some are still being read back. */
    loading: files.length + lost < imageIds.length,
  };
};
