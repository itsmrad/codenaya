import { useSyncExternalStore } from "react";
import { z } from "zod";

import { detectCredential } from "@/features/integrations/credential-guard";

import { MAX_CHAT_IMAGES } from "../chat-images";
import {
  MAX_SELECTED_ELEMENTS,
  type SelectedElement,
  elementLabel,
  selectedElementSchema,
} from "../selected-elements";
import { PENDING_START_MAX_AGE } from "@/lib/pending-intent";

import { CHAT_DRAFT_KEY_PREFIX, START_DRAFT_KEY, onClearChatDrafts, storedChatDraftKeys } from "./clear-chat-drafts";

/**
 * What the chat composer holds before it is sent, one draft per project and
 * conversation, saved to localStorage so a reload or another project never
 * loses or shows the wrong one. Like `use-agent-model.ts`, an in-memory copy
 * keeps it working for the session when storage is missing or full.
 */

export interface ChatContext {
  id: string;
  fileName: string;
  content: string;
  startLine: number;
  endLine: number;
  /** A text file the user attached, whole, instead of a selection from the project. */
  document?: true;
}

export interface ChatDraft {
  text: string;
  /** Code selections from the editor. */
  contexts: ChatContext[];
  /** Preview elements picked for the message (#227), at most MAX_SELECTED_ELEMENTS. */
  elements: (SelectedElement & { key: string })[];
  /** The pictures attached to it, in order. The files are in draft-images.ts, which may have lost some. */
  imageIds: string[];
  /** The last send got no answer, so this text may already be in the chat. */
  unconfirmed?: true;
}

export const EMPTY_DRAFT: ChatDraft = { text: "", contexts: [], elements: [], imageIds: [] };

export { CHAT_DRAFT_KEY_PREFIX };
const KEY_PREFIX = CHAT_DRAFT_KEY_PREFIX;
export const DRAFT_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
/** Pictures of a first prompt go with the prompt, which a sign-in keeps for an hour. */
const maxAge = (key: string) => (key === START_DRAFT_KEY ? PENDING_START_MAX_AGE : DRAFT_MAX_AGE_MS);

/** `null`: the project has no conversation yet (or its list is still loading). */
export const chatDraftKey = (projectId: string, conversationId: string | null) =>
  `${KEY_PREFIX}${projectId}:${conversationId ?? "new"}`;

// Each field falls back on its own, so an older or damaged copy keeps what still reads.
const storedDraftSchema = z.object({
  text: z.string().catch(""),
  contexts: z
    .array(
      z.object({
        id: z.string(),
        fileName: z.string(),
        content: z.string(),
        startLine: z.number(),
        endLine: z.number(),
        document: z.literal(true).optional().catch(undefined),
      }),
    )
    .catch([]),
  elements: z
    .array(selectedElementSchema.extend({ key: z.string() }))
    .max(MAX_SELECTED_ELEMENTS)
    .catch([]),
  imageIds: z.array(z.string()).catch([]),
  // Before pictures were saved, a draft only knew how many it had. They are gone, which the composer still says.
  // shortcut: drop it with `followUp` below.
  imageCount: z.number().int().min(0).max(MAX_CHAT_IMAGES).catch(0),
  // A message queued in the browser, before the queue moved to the server (ADR 0020). Its text goes back in the box.
  // shortcut: drop it once no draft from then is left (DRAFT_MAX_AGE_MS).
  followUp: z.object({ text: z.string() }).optional().catch(undefined),
  unconfirmed: z.literal(true).optional().catch(undefined),
  savedAt: z.number().optional().catch(undefined),
});

const joinText = (...parts: string[]) => parts.filter(Boolean).join("\n");

const parseStored = (key: string, raw: string | null): ChatDraft => {
  if (!raw) return EMPTY_DRAFT;
  try {
    const parsed = storedDraftSchema.safeParse(JSON.parse(raw));
    if (!parsed.success) return EMPTY_DRAFT;
    const { savedAt, followUp, imageCount, ...draft } = parsed.data;
    if (savedAt !== undefined && Date.now() - savedAt > maxAge(key)) return EMPTY_DRAFT;
    const lost = Array.from({ length: imageCount }, (_, index) => `lost-${index}`);
    return { ...draft, imageIds: [...draft.imageIds, ...lost], text: joinText(draft.text, followUp?.text ?? "") } as ChatDraft;
  } catch {
    return EMPTY_DRAFT;
  }
};

const hasContent = ({ text, contexts, elements, imageIds, unconfirmed }: ChatDraft) =>
  Boolean(text || contexts.length || elements.length || imageIds.length || unconfirmed);

/** The draft without what the credential guard would refuse to send, so no secret is written to disk. */
const storable = (draft: ChatDraft): ChatDraft => {
  const refused = (text: string) => detectCredential(text).detected;
  const textAndCode = [draft.text, ...draft.contexts.map((context) => context.content)].join("\n");
  const elements = draft.elements.filter(
    (element) => !refused(Object.values(element).flat().join("\n")),
  );
  return refused(textAndCode) ? EMPTY_DRAFT : { ...draft, elements };
};

const drafts = new Map<string, ChatDraft>();
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((listener) => listener());

export const readChatDraft = (key: string): ChatDraft => {
  let draft = drafts.get(key);
  if (!draft) {
    try {
      const raw = localStorage.getItem(key);
      draft = parseStored(key, raw);
      if (raw && draft === EMPTY_DRAFT) localStorage.removeItem(key);
    } catch {
      draft = EMPTY_DRAFT;
    }
    drafts.set(key, draft);
  }
  return draft;
};

/** The pictures of every saved draft, also of chats that are not open. */
export const savedDraftImageIds = () =>
  new Set(storedChatDraftKeys().flatMap((key) => parseStored(key, localStorage.getItem(key)).imageIds));

// shortcut: written on every change, with no debounce to lose or flush; debounce it if
// very large code selections ever make typing lag.
export const updateChatDraft = (key: string, patch: Partial<ChatDraft>) => {
  const draft = { ...readChatDraft(key), ...patch };
  drafts.set(key, draft);
  try {
    const stored = storable(draft);
    if (hasContent(stored)) localStorage.setItem(key, JSON.stringify({ ...stored, savedAt: Date.now() }));
    else localStorage.removeItem(key);
  } catch {
    // Storage is full or blocked: the in-memory draft still works for this session. Drop the
    // older copy, or a reload would bring back something already sent.
    try {
      localStorage.removeItem(key);
    } catch {
      // No storage at all.
    }
  }
  notify();
};

/** Adds text after what is already typed. */
export const appendChatDraftText = (key: string, text: string) =>
  updateChatDraft(key, { text: joinText(readChatDraft(key).text, text) });

const merge = (first: ChatDraft, second: ChatDraft): ChatDraft => ({
  text: joinText(first.text, second.text),
  contexts: [...first.contexts, ...second.contexts],
  elements: [...first.elements, ...second.elements].slice(0, MAX_SELECTED_ELEMENTS),
  imageIds: [...new Set([...first.imageIds, ...second.imageIds])],
  unconfirmed: first.unconfirmed ?? second.unconfirmed,
});

/** Puts a message that was not sent back, before anything typed since. */
export const restoreChatDraft = (key: string, message: ChatDraft) =>
  updateChatDraft(key, merge(message, readChatDraft(key)));

/** Moves what was written before the project had a conversation into `conversationId`'s draft. */
export const adoptNewChatDraft = (projectId: string, conversationId: string) => {
  const from = chatDraftKey(projectId, null);
  const draft = readChatDraft(from);
  if (!hasContent(draft)) return;
  const to = chatDraftKey(projectId, conversationId);
  updateChatDraft(to, merge(readChatDraft(to), draft));
  updateChatDraft(from, EMPTY_DRAFT);
};

// The draft on screen. The editor and the preview add to it without knowing the conversation.
let activeKey: string | null = null;
export const setActiveChatDraft = (key: string | null) => {
  activeKey = key;
};

export const addChatContext = (context: Omit<ChatContext, "id">) => {
  if (!activeKey) return;
  const { contexts } = readChatDraft(activeKey);
  updateChatDraft(activeKey, { contexts: [...contexts, { ...context, id: crypto.randomUUID() }] });
};

/** The key it got in the draft, or false, adding nothing, when the message already has the most elements. */
export const addChatElement = (element: SelectedElement): string | false => {
  if (!activeKey) return false;
  const { elements } = readChatDraft(activeKey);
  if (elements.length >= MAX_SELECTED_ELEMENTS) return false;
  const key = crypto.randomUUID();
  updateChatDraft(activeKey, { elements: [...elements, { ...element, key }] });
  return key;
};

/** Attaches the element, and writes the user's note on it below what is typed, where it can still be changed. False like `addChatElement`. */
export const addChatNote = (element: SelectedElement, note: string) => {
  if (!activeKey || !addChatElement(element)) return false;
  appendChatDraftText(activeKey, `Note on ${elementLabel(element)}: ${note}`);
  return true;
};

const onStorage = (event: StorageEvent) => {
  // Another tab changed one draft, or cleared the storage (a null key).
  if (event.key === null) drafts.clear();
  else if (!drafts.delete(event.key)) return;
  notify();
};

// One listener for as long as the cache lives: unmounting the composer must not
// leave this tab holding a draft another tab already sent or removed.
if (typeof window !== "undefined") window.addEventListener("storage", onStorage);

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

/** True when the composer on screen is the one for this draft. */
export const isChatComposerShowing = (key: string) => activeKey === key;

let draftEpoch = 0;
/** Bumps when sign-out clears drafts, so a send still in flight does not write them back. */
export const chatDraftEpoch = () => draftEpoch;

onClearChatDrafts(() => {
  drafts.clear();
  draftEpoch += 1;
  notify();
});

export const useChatDraft = (key: string) =>
  // Server render has no storage; the client re-renders with the saved draft.
  useSyncExternalStore(subscribe, () => readChatDraft(key), () => EMPTY_DRAFT);

/** Whether a message not sent yet still holds the element: false once it is removed or sent. */
export const useChatElementAttached = (key: string) =>
  useSyncExternalStore(subscribe, () => [...drafts.values()].some(({ elements }) => elements.some((element) => element.key === key)), () => false);

/** Only the unanswered-send flag, so its reader does not re-render as the user types. */
export const useUnconfirmed = (key: string) =>
  useSyncExternalStore(subscribe, () => Boolean(readChatDraft(key).unconfirmed), () => false);
