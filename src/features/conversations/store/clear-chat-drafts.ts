/** Shared prefix for every saved chat draft. Kept here so sign-out can clear them without loading the draft store. */
export const CHAT_DRAFT_KEY_PREFIX = "codenaya:chat-draft:";
/** The pictures of the prompt that starts a project (projects/hooks/use-start-pictures.tsx). No project has this id. */
export const START_DRAFT_KEY = `${CHAT_DRAFT_KEY_PREFIX}start:new`;
/** The unsent comments on lines of code (editor/store/use-line-comments.ts), cleared with the drafts. */
export const LINE_COMMENTS_KEY = "codenaya:line-comments";
/** The pictures of those drafts (draft-images.ts), an IndexedDB database. */
export const DRAFT_IMAGES_DB = "codenaya-draft-images";

const listeners = new Set<() => void>();

/** Called when chat-drafts loads, so a later clear also drops the in-memory copy. */
export const onClearChatDrafts = (listener: () => void) => {
  listeners.add(listener);
};

export const storedChatDraftKeys = () => {
  const keys: string[] = [];
  try {
    for (let index = 0; index < localStorage.length; index += 1) {
      const key = localStorage.key(index);
      if (key?.startsWith(CHAT_DRAFT_KEY_PREFIX)) keys.push(key);
    }
  } catch {
    // No storage at all.
  }
  return keys;
};

/** Removes every saved chat draft, with its pictures, and unsent line comment. Synchronous: sign-out may leave the page before a lazy import would load. */
export const clearAllChatDrafts = () => {
  try {
    for (const key of storedChatDraftKeys()) localStorage.removeItem(key);
    localStorage.removeItem(LINE_COMMENTS_KEY);
  } catch {
    // No storage at all.
  }
  try {
    indexedDB.deleteDatabase(DRAFT_IMAGES_DB);
  } catch {
    // No IndexedDB, so nothing was saved.
  }
  listeners.forEach((listener) => listener());
};
