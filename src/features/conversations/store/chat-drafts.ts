import { useSyncExternalStore } from "react";
import { z } from "zod";

import { detectCredential } from "@/features/integrations/credential-guard";

import type { FollowUp } from "../follow-up";
import {
  MAX_SELECTED_ELEMENTS,
  type SelectedElement,
  selectedElementSchema,
} from "../selected-elements";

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
}

/** A queued follow-up and the page load that queued it; see `isOwnFollowUp`. */
export interface QueuedFollowUp extends FollowUp {
  owner: string;
}

export interface ChatDraft {
  text: string;
  /** Code selections from the editor. */
  contexts: ChatContext[];
  /** Preview elements picked for the message (#227), at most MAX_SELECTED_ELEMENTS. */
  elements: (SelectedElement & { key: string })[];
  /** Images attached to it. The images themselves are never saved, so a restored draft only knows how many it lost. */
  imageCount: number;
  /** The one message typed during a run, sent when it ends (#257). */
  followUp?: QueuedFollowUp;
  /** The last send got no answer, so this text may already be in the chat. */
  unconfirmed?: true;
}

export const EMPTY_DRAFT: ChatDraft = { text: "", contexts: [], elements: [], imageCount: 0 };

export const CHAT_DRAFT_KEY_PREFIX = "codenaya:chat-draft:";
const KEY_PREFIX = CHAT_DRAFT_KEY_PREFIX;
const DRAFT_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

/** `null`: the project has no conversation yet (or its list is still loading). */
export const chatDraftKey = (projectId: string, conversationId: string | null) =>
  `${KEY_PREFIX}${projectId}:${conversationId ?? "new"}`;

/**
 * This page load. A follow-up is sent only by the load that queued it: after a
 * reload, or in a second tab, the user confirms it first. That also keeps two
 * tabs from sending it twice.
 */
const PAGE_LOAD_ID = crypto.randomUUID();
export const isOwnFollowUp = (followUp: QueuedFollowUp) => followUp.owner === PAGE_LOAD_ID;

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
      }),
    )
    .catch([]),
  elements: z
    .array(selectedElementSchema.extend({ key: z.string() }))
    .max(MAX_SELECTED_ELEMENTS)
    .catch([]),
  imageCount: z.number().int().nonnegative().catch(0),
  followUp: z
    .object({
      text: z.string().min(1),
      afterMessageId: z.string(),
      mode: z.enum(["plan", "swarm"]).optional(),
      model: z.object({ keyId: z.string().optional(), modelId: z.string() }).optional(),
      owner: z.string(),
    })
    .optional()
    .catch(undefined),
  unconfirmed: z.literal(true).optional().catch(undefined),
  savedAt: z.number().optional().catch(undefined),
});

const parseStored = (raw: string | null): ChatDraft => {
  if (!raw) return EMPTY_DRAFT;
  try {
    const parsed = storedDraftSchema.safeParse(JSON.parse(raw));
    if (!parsed.success) return EMPTY_DRAFT;
    const { savedAt, ...draft } = parsed.data;
    if (savedAt !== undefined && Date.now() - savedAt > DRAFT_MAX_AGE_MS) return EMPTY_DRAFT;
    return draft as ChatDraft;
  } catch {
    return EMPTY_DRAFT;
  }
};

const hasContent = ({ text, contexts, elements, imageCount, followUp, unconfirmed }: ChatDraft) =>
  Boolean(text || contexts.length || elements.length || imageCount || followUp || unconfirmed);

/** The draft without what the credential guard would refuse to send, so no secret is written to disk. */
const storable = (draft: ChatDraft): ChatDraft => {
  const refused = (text: string) => detectCredential(text).detected;
  const textAndCode = [draft.text, ...draft.contexts.map((context) => context.content)].join("\n");
  const elements = draft.elements.filter(
    (element) => !refused(Object.values(element).flat().join("\n")),
  );
  return {
    ...(refused(textAndCode) ? EMPTY_DRAFT : { ...draft, elements }),
    followUp: draft.followUp && !refused(draft.followUp.text) ? draft.followUp : undefined,
  };
};

const drafts = new Map<string, ChatDraft>();
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((listener) => listener());

export const readChatDraft = (key: string): ChatDraft => {
  let draft = drafts.get(key);
  if (!draft) {
    try {
      const raw = localStorage.getItem(key);
      draft = parseStored(raw);
      if (raw && draft === EMPTY_DRAFT) localStorage.removeItem(key);
    } catch {
      draft = EMPTY_DRAFT;
    }
    drafts.set(key, draft);
  }
  return draft;
};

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

const joinText = (...parts: string[]) => parts.filter(Boolean).join("\n");

/** Adds text after what is already typed. */
export const appendChatDraftText = (key: string, text: string) =>
  updateChatDraft(key, { text: joinText(readChatDraft(key).text, text) });

const merge = (first: ChatDraft, second: ChatDraft): ChatDraft => ({
  text: joinText(first.text, second.text),
  contexts: [...first.contexts, ...second.contexts],
  elements: [...first.elements, ...second.elements].slice(0, MAX_SELECTED_ELEMENTS),
  imageCount: Math.max(first.imageCount, second.imageCount),
  followUp: first.followUp ?? second.followUp,
  unconfirmed: first.unconfirmed ?? second.unconfirmed,
});

/** Puts a message that was not sent back, before anything typed since. */
export const restoreChatDraft = (key: string, message: Omit<ChatDraft, "followUp">) =>
  updateChatDraft(key, merge(message, readChatDraft(key)));

/** Moves what was written before the project had a conversation into `conversationId`'s draft. */
export const adoptNewChatDraft = (projectId: string, conversationId: string) => {
  const from = chatDraftKey(projectId, null);
  const draft = readChatDraft(from);
  if (!hasContent(draft)) return;
  const to = chatDraftKey(projectId, conversationId);
  updateChatDraft(to, merge(readChatDraft(to), draft));
  updateChatDraft(from, { ...EMPTY_DRAFT, followUp: undefined });
};

export const setFollowUp = (key: string, followUp: FollowUp | null) =>
  updateChatDraft(key, { followUp: followUp ? { ...followUp, owner: PAGE_LOAD_ID } : undefined });

/** Removes and returns the follow-up, so it is acted on once. */
export const takeFollowUp = (key: string) => {
  const { followUp } = readChatDraft(key);
  if (followUp) setFollowUp(key, null);
  return followUp ?? null;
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

/** False, adding nothing, when the message already has the most elements. */
export const addChatElement = (element: SelectedElement) => {
  if (!activeKey) return false;
  const { elements } = readChatDraft(activeKey);
  if (elements.length >= MAX_SELECTED_ELEMENTS) return false;
  updateChatDraft(activeKey, { elements: [...elements, { ...element, key: crypto.randomUUID() }] });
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

export const isChatComposerMounted = () => activeKey !== null;

/** Drops every saved chat draft, e.g. on sign-out or a user switch. */
export const clearAllChatDrafts = () => {
  drafts.clear();
  try {
    const keys: string[] = [];
    for (let index = 0; index < localStorage.length; index += 1) {
      const key = localStorage.key(index);
      if (key?.startsWith(KEY_PREFIX)) keys.push(key);
    }
    for (const key of keys) localStorage.removeItem(key);
  } catch {
    // No storage at all.
  }
  notify();
};

export const useChatDraft = (key: string) =>
  // Server render has no storage; the client re-renders with the saved draft.
  useSyncExternalStore(subscribe, () => readChatDraft(key), () => EMPTY_DRAFT);

/** Only the follow-up, so its reader does not re-render as the user types. */
export const useFollowUp = (key: string) =>
  useSyncExternalStore(subscribe, () => readChatDraft(key).followUp, () => undefined);

/** Only the unanswered-send flag, so its reader does not re-render as the user types. */
export const useUnconfirmed = (key: string) =>
  useSyncExternalStore(subscribe, () => Boolean(readChatDraft(key).unconfirmed), () => false);
