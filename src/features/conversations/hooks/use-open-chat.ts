import { toast } from "sonner";
import { useRef, useState } from "react";

import type { Id } from "../../../../convex/_generated/dataModel";
import { DEFAULT_CONVERSATION_TITLE } from "../constants";
import { useChatStore } from "../store/use-chat-store";
import { useConversations, useCreateConversation } from "./use-conversations";

/** Which of the project's chats is open, and opening another or a new one. */
export const useOpenChat = (projectId: Id<"projects">) => {
  const selectedConversationId = useChatStore((state) => state.selectedConversations[projectId]) ?? null;
  const selectConversation = useChatStore((state) => state.selectConversation);
  const [openingConversation, setOpeningConversation] = useState(false);
  const [openingFrom, setOpeningFrom] = useState<Id<"conversations"> | null>(null);
  const creating = useRef<Promise<Id<"conversations"> | null> | null>(null);

  const createConversation = useCreateConversation();
  const conversations = useConversations(projectId);

  const activeConversationId =
    selectedConversationId ?? conversations?.[0]?._id ?? null;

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

  return {
    conversations,
    activeConversationId,
    selectConversation,
    /** The new chat being created, if one is. */
    creating,
    openingConversation,
    showingPendingNew,
    handleCreateConversation,
  };
};
