import { useEffect } from "react";
import { useSearchParams } from "next/navigation";

import { useConversations } from "@/features/conversations/hooks/use-conversations";
import { useChatStore } from "@/features/conversations/store/use-chat-store";

import type { Id } from "../../../../convex/_generated/dataModel";
import { useChatPanelStore } from "../store/use-chat-panel-store";

/**
 * Opens the chat a link names (`/projects/<id>?chat=<id>`), then takes it out of
 * the address, so a reload keeps the chat picked since. An id that isn't one of
 * this project's chats changes nothing. An effect, not a first state: Next
 * keeps a left page, so the link can reach one that is already open.
 */
export const useLinkedChat = (projectId: string, showChat: () => void) => {
  const linkedChat = useSearchParams().get("chat");
  const conversations = useConversations(projectId as Id<"projects">);
  useEffect(() => {
    if (!linkedChat || !conversations) return;
    const chat = conversations.find(({ _id }) => _id === linkedChat);
    if (chat) {
      useChatStore.getState().selectConversation(projectId, chat._id);
      useChatPanelStore.getState().setHidden(false);
      showChat();
    }
    const url = new URL(window.location.href);
    url.searchParams.delete("chat");
    window.history.replaceState(null, "", url);
  }, [linkedChat, conversations, projectId, showChat]);
};
