import { toast } from "sonner";
import { useRef, useState } from "react";

import { loadIdeLayout } from "@/features/projects/utils/ide-session";

import type { Id } from "../../../../convex/_generated/dataModel";
import { DEFAULT_CONVERSATION_TITLE } from "../constants";
import { useChatStore } from "../store/use-chat-store";
import { useConversation, useConversations, useCreateConversation } from "./use-conversations";

/** Which of the project's chats is open, and opening another or a new one. */
export const useOpenChat = (projectId: Id<"projects">) => {
  const selectedConversationId = useChatStore((state) => state.selectedConversations[projectId]) ?? null;
  /** The chat picked in the visit before this one; null when it is gone, put away or a bot's, undefined until the list loads. */
  const [reopenedId, setReopenedId] = useState<Id<"conversations"> | null>();
  const selectConversation = useChatStore((state) => state.selectConversation);
  const [openingConversation, setOpeningConversation] = useState(false);
  const [openingFrom, setOpeningFrom] = useState<Id<"conversations"> | null>(null);
  const creating = useRef<Promise<Id<"conversations"> | null> | null>(null);

  const createConversation = useCreateConversation();
  const conversations = useConversations(projectId);

  const ownConversationId = conversations?.[0]?._id ?? null;
  // Decided once: a saved chat that is listed again later must not replace the open one.
  if (conversations && reopenedId === undefined) {
    const { chatId } = loadIdeLayout(projectId);
    setReopenedId(conversations.find(({ _id }) => _id === chatId)?._id ?? null);
  }
  const pickedId = selectedConversationId ?? reopenedId ?? null;
  // Null once it is deleted, here or in another tab. One put away stays open.
  const picked = useConversation(pickedId);
  const activeConversationId = (picked === null ? null : pickedId) ?? ownConversationId;

  const activeConversation = useConversation(activeConversationId);
  // Opened from the bots page, to read what the bot answered (ADR 0017).
  const botChat = activeConversation?.botId !== undefined;

  // The pending "new" draft shows only while the chat that was open at the click is still open.
  const showingPendingNew = openingConversation && activeConversationId === openingFrom;

  const handleCreateConversation = () => {
    if (creating.current) return creating.current;
    setOpeningFrom(activeConversationId);
    setOpeningConversation(true);
    creating.current = (async () => {
      try {
        const newConversationId = await createConversation({
          projectId,
          title: DEFAULT_CONVERSATION_TITLE,
        });
        selectConversation(projectId, newConversationId);
        return newConversationId;
      } catch {
        toast.error("Unable to create new conversation");
        return null;
      } finally {
        creating.current = null;
        setOpeningConversation(false);
      }
    })();
    return creating.current;
  };

  const leaveBotChat = () => {
    if (ownConversationId) selectConversation(projectId, ownConversationId);
    else void handleCreateConversation();
  };

  return {
    conversations,
    /** The user's own newest chat; null when there is none, or while they load. */
    ownConversationId,
    activeConversationId,
    activeConversation,
    /** The open chat is a bot's, where nobody can reply. */
    botChat,
    leaveBotChat,
    selectConversation,
    /** The new chat being created, if one is. */
    creating,
    openingConversation,
    showingPendingNew,
    handleCreateConversation,
  };
};
