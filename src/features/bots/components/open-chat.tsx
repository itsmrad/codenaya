import { useRouter } from "next/navigation";

import { Button } from "@/components/ui/button";
import { useChatStore } from "@/features/conversations/store/use-chat-store";

import type { Id } from "../../../../convex/_generated/dataModel";

/** Opens the project at the chat of a bot's run. */
export const OpenChat = ({ botName, projectId, conversationId }: {
  botName: string; projectId: Id<"projects">; conversationId: Id<"conversations">;
}) => {
  const router = useRouter();
  const selectConversation = useChatStore((state) => state.selectConversation);
  return (
    <Button
      type="button"
      variant="link"
      size="sm"
      aria-label={`Open the chat of ${botName}`}
      className="h-auto min-h-7 px-0 text-xs text-brand-text pointer-coarse:min-h-11"
      onClick={() => {
        selectConversation(projectId, conversationId);
        router.push(`/projects/${projectId}`);
      }}
    >
      Open chat
    </Button>
  );
};
