import { useEffect } from "react";
import { useSearchParams } from "next/navigation";

import { useChatStore } from "@/features/conversations/store/use-chat-store";

import type { Id } from "../../../../convex/_generated/dataModel";
import { useChatPanelStore } from "../store/use-chat-panel-store";

/**
 * Opens the chat a link names (`/projects/<id>?chat=<id>`), then takes it out of
 * the address, so a reload keeps the chat picked since. The chat panel ignores
 * an id that isn't one of this project's chats. An effect, not a first state:
 * Next keeps a left page, so the link can reach one that is already open.
 */
export const useLinkedChat = (projectId: string, showChat: () => void) => {
  const linkedChat = useSearchParams().get("chat");
  useEffect(() => {
    if (!linkedChat) return;
    useChatStore.getState().selectConversation(projectId, linkedChat as Id<"conversations">);
    useChatPanelStore.getState().setHidden(false);
    showChat();
    const url = new URL(window.location.href);
    url.searchParams.delete("chat");
    window.history.replaceState(null, "", url);
  }, [linkedChat, projectId, showChat]);
};
