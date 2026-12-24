import {
  adoptNewChatDraft,
  type ChatDraft,
  clearChatDraft,
  EMPTY_CHAT_DRAFT,
  flushChatDrafts,
  isNewChatDraftKey,
  loadChatDraft,
  mergeSavedAndTyped,
  saveChatDraftNow,
  scheduleChatDraft,
} from "./chat-drafts";

/** `project:new` became `project:conversation`: the first message of a new chat created it. */
const becameConversation = (from: string, to: string) =>
  isNewChatDraftKey(from) && !isNewChatDraftKey(to) && to.startsWith(from.slice(0, -"new".length));

/**
 * What the message box holds, and the one chat it belongs to. It changes both
 * together, so one chat's text is never saved under another chat's key.
 * `notice` gets the line to show above the box, or nothing to clear it.
 */
export const createDraftBox = (notice: (message?: string) => void) => {
  let key: string | undefined;
  let draft: ChatDraft = EMPTY_CHAT_DRAFT;
  /** False until the saved draft is in: the box then holds only what was typed since the chat opened. */
  let loaded = false;
  let turn = 0;
  let adopted: { from: string; to: string } | undefined;
  const listeners = new Set<() => void>();

  // Disk work runs in order, so leaving a chat is saved before the next one (or the same one again) is read.
  let jobs: Promise<void> = Promise.resolve();
  const queue = (job: () => unknown) => (jobs = jobs.then(job).then(() => undefined, () => undefined));

  const put = (next: ChatDraft) => {
    draft = next;
    listeners.forEach((listener) => listener());
  };
  const save = () => {
    if (!key || !loaded) return;
    const [to, content] = [key, draft];
    void queue(() => scheduleChatDraft(to, content));
  };

  return {
    get: () => draft,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    /** The person changed the text or the pictures. */
    change: (update: (current: ChatDraft) => ChatDraft) => {
      put(update(draft));
      save();
    },
    /** Another chat is on screen; undefined when none is (or the box goes away). */
    open: (next: string | undefined) => {
      if (next === key) return;
      const [from, left, complete] = [key, draft, loaded];
      const mine = ++turn;
      key = next;
      if (from && next && becameConversation(from, next)) {
        adopted = { from, to: next };
        const [projectId, conversationId] = next.split(":");
        void queue(() => adoptNewChatDraft(projectId, conversationId));
        // The box keeps its text, so what was typed since the last save goes along.
        if (complete) return save();
      } else if (from) {
        if (complete) void queue(() => saveChatDraftNow(from, left));
        else if (left.text || left.images.length)
          void queue(async () => saveChatDraftNow(from, mergeSavedAndTyped(await loadChatDraft(from), left)));
        put(EMPTY_CHAT_DRAFT);
        notice();
      }
      loaded = false;
      if (!next) return;
      void queue(async () => {
        const saved = await loadChatDraft(next).catch(() => ({ ...EMPTY_CHAT_DRAFT, missingImages: false }));
        if (mine !== turn) return;
        loaded = true;
        put(mergeSavedAndTyped({ text: saved.text, images: saved.images }, draft));
        save();
        if (saved.missingImages) notice("Add the picture again.");
      });
    },
    /** The message typed in `sentKey` is saved on the server: drop its draft, also after a switch to another chat. */
    sent: (sentKey: string | undefined) =>
      queue(async () => {
        if (!sentKey) return;
        const home = adopted?.from === sentKey ? adopted.to : sentKey;
        if (home === key) put(EMPTY_CHAT_DRAFT);
        await clearChatDraft(home);
      }),
    /** Every draft was cleared (signed out). */
    reset: () => {
      turn++;
      loaded = true;
      put(EMPTY_CHAT_DRAFT);
      notice();
    },
    flush: () => queue(flushChatDrafts),
  };
};
