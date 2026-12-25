import { create } from "zustand";

import { saveIdeLayout } from "@/features/projects/utils/ide-session";

import type { Id } from "../../../../convex/_generated/dataModel";
import type { ComposerMode } from "../components/plan-mode-toggle";

/** How a send ended; see `sendMessage` in conversation-sidebar.tsx. */
export type SendResult = "sent" | "failed" | "blocked" | "unknown";

/**
 * A message to send once the agent is free, from outside the chat: "Ask agent
 * to fix" (#300), the preview's "Fix with AI" (#223).
 */
export interface QueuedMessage {
  projectId: string;
  text: string;
  /** Runs once the message is sent, not when it is refused or fails. */
  onSent?: () => void;
  /** Taken and in flight; it stays queued until the send settles. */
  sending?: boolean;
}

interface ChatStore {
  queuedMessage: QueuedMessage | null;
  /** Ignored while a message is sending, so a click mid-send doesn't send again. */
  queueMessage: (message: QueuedMessage) => void;
  /**
   * The queued text for `projectId`, now marked as sending; null when none, or
   * when it is already sending. Call `finishQueuedMessage` once the send settles.
   */
  takeQueuedMessage: (projectId: string) => string | null;
  /** Clears the taken message; its `onSent` runs only when it was sent. */
  finishQueuedMessage: (result: SendResult) => void;
  /** Drops `message` if it is still waiting, e.g. when the panel that queued it closes. */
  unqueueMessage: (message: QueuedMessage) => void;
  /** The chat is sending a message (typed or queued); mirrored from its pending state. */
  sendPending: boolean;
  /** The chat picked in each project, also saved in this browser for the next visit. Here, not in the panel, which remounts when the window crosses the compact width. */
  selectedConversations: Partial<Record<string, Id<"conversations">>>;
  selectConversation: (projectId: string, conversationId: Id<"conversations">) => void;
  /** The message picked in the search, until its chat has scrolled to it. */
  jumpTarget: { conversationId: Id<"conversations">; messageId: Id<"messages"> } | null;
  setJumpTarget: (target: ChatStore["jumpTarget"]) => void;
  /** Opens "Find in this chat"; null while no chat with messages is open. */
  openFind: (() => void) | null;
  /** Build, Ask / Plan or Swarm, as picked in each project. Here for the same reason. */
  chosenModes: Partial<Record<string, ComposerMode>>;
  chooseMode: (projectId: string, mode: ComposerMode) => void;
}

export const useChatStore = create<ChatStore>()((set, get) => ({
  queuedMessage: null,
  queueMessage: (message) => {
    if (!get().queuedMessage?.sending) set({ queuedMessage: message });
  },
  // Only the chat of the project it was queued for may send it.
  takeQueuedMessage: (projectId) => {
    const queued = get().queuedMessage;
    if (queued?.projectId !== projectId || queued.sending) return null;
    set({ queuedMessage: { ...queued, sending: true } });
    return queued.text;
  },
  finishQueuedMessage: (result) => {
    const queued = get().queuedMessage;
    set({ queuedMessage: null });
    if (result === "sent") queued?.onSent?.();
  },
  // Once taken, the message is a new object marked sending, so this leaves it be.
  unqueueMessage: (message) => {
    if (get().queuedMessage === message) set({ queuedMessage: null });
  },
  sendPending: false,
  selectedConversations: {},
  selectConversation: (projectId, conversationId) => {
    set(({ selectedConversations }) => ({
      selectedConversations: { ...selectedConversations, [projectId]: conversationId },
    }));
    saveIdeLayout(projectId, { chatId: conversationId });
  },
  jumpTarget: null,
  setJumpTarget: (jumpTarget) => set({ jumpTarget }),
  openFind: null,
  chosenModes: {},
  chooseMode: (projectId, mode) =>
    set(({ chosenModes }) => ({ chosenModes: { ...chosenModes, [projectId]: mode } })),
}));

/**
 * Why a send queued from `projectId` must wait, or null. "sending": the chat is
 * sending, or this project already has a message queued. "other-project": the
 * one queue slot holds another project's message, which a new one would replace.
 */
export const chatSendBlock = (
  state: Pick<ChatStore, "sendPending" | "queuedMessage">,
  projectId: string,
) =>
  state.sendPending || state.queuedMessage?.projectId === projectId
    ? ("sending" as const)
    : state.queuedMessage
      ? ("other-project" as const)
      : null;

/** Sends the message queued for `projectId` once through `send`, if there is one. */
export const sendQueuedMessage = async (
  projectId: string,
  send: (text: string) => Promise<SendResult>,
) => {
  const { takeQueuedMessage, finishQueuedMessage } = useChatStore.getState();
  const text = takeQueuedMessage(projectId);
  if (text === null) return;
  let result: SendResult = "blocked";
  try {
    result = await send(text);
  } finally {
    finishQueuedMessage(result);
  }
};
