import { ListXIcon, SearchIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { useIsMac } from "@/lib/hooks/use-is-mac";
import { formatShortcutKey } from "@/lib/shortcuts";

import { useQuietChat } from "../hooks/use-quiet-chat";
import { useChatStore } from "../store/use-chat-store";

/** Find and "Hide technical steps", for the chat and a helper's window alike. */
export const ChatViewButtons = () => {
  const { quiet, toggleQuiet } = useQuietChat();
  const openFind = useChatStore((state) => state.openFind);
  const isMac = useIsMac();
  return (
    <>
      {openFind && (
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label="Find in this chat"
          title={`Find in this chat (${["mod", "f"].map((key) => formatShortcutKey(key, isMac)).join(isMac ? "" : "+")})`}
          className="rounded-sm max-md:size-11 text-muted-foreground hover:text-foreground"
          onClick={openFind}
        >
          <SearchIcon className="size-4" />
        </Button>
      )}
      <Button
        size="icon-sm"
        variant="ghost"
        aria-label="Hide technical steps"
        aria-pressed={quiet}
        title={quiet ? "Show technical steps" : "Hide technical steps"}
        className="rounded-sm max-md:size-11 text-muted-foreground hover:text-foreground aria-pressed:bg-accent aria-pressed:text-foreground"
        onClick={toggleQuiet}
      >
        <ListXIcon className="size-4" />
      </Button>
    </>
  );
};
