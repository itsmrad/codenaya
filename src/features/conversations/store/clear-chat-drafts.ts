/** Shared prefix for every saved chat draft. Kept here so sign-out can clear them without loading the draft store. */
export const CHAT_DRAFT_KEY_PREFIX = "codenaya:chat-draft:";

const listeners = new Set<() => void>();

/** Called when chat-drafts loads, so a later clear also drops the in-memory copy. */
export const onClearChatDrafts = (listener: () => void) => {
  listeners.add(listener);
};

/** Removes every saved chat draft. Synchronous: sign-out may leave the page before a lazy import would load. */
export const clearAllChatDrafts = () => {
  try {
    const keys: string[] = [];
    for (let index = 0; index < localStorage.length; index += 1) {
      const key = localStorage.key(index);
      if (key?.startsWith(CHAT_DRAFT_KEY_PREFIX)) keys.push(key);
    }
    for (const key of keys) localStorage.removeItem(key);
  } catch {
    // No storage at all.
  }
  listeners.forEach((listener) => listener());
};
