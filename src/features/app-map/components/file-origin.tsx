import { useEffect, useState } from "react";
import { useConvex } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { HistoryIcon } from "lucide-react";

import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useChatStore } from "@/features/conversations/store/use-chat-store";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";

type Origin = FunctionReturnType<typeof api.provenance.ofFile>;
type MessageLink = NonNullable<NonNullable<Origin>["created"]>;

export interface FileOriginProps {
  projectId: Id<"projects">;
  fileId: Id<"files">;
  name: string;
  /** Brings the chat to the front. */
  onShowChat: () => void;
}

/** Asked once each time it opens: a subscription would read the replies again on every message. */
const OriginText = ({ projectId, fileId, onShowMessage }: Pick<FileOriginProps, "projectId" | "fileId"> & { onShowMessage: () => void }) => {
  const convex = useConvex();
  const [origin, setOrigin] = useState<Origin | "failed">();
  useEffect(() => {
    let stale = false;
    convex.query(api.provenance.ofFile, { fileId }).then(
      (found) => !stale && setOrigin(found),
      () => !stale && setOrigin("failed"),
    );
    return () => {
      stale = true;
    };
  }, [convex, fileId]);

  if (origin === undefined) return <p role="status">Looking through the chats…</p>;
  if (origin === "failed") return <p role="alert">This could not be loaded. Close it and try again.</p>;
  if (origin === null) return <p>This file is gone.</p>;

  const message = (link: MessageLink) =>
    link.shown ? (
      <button
        type="button"
        onClick={() => {
          const chats = useChatStore.getState();
          chats.setJumpTarget({ conversationId: link.conversationId, messageId: link.messageId });
          chats.selectConversation(projectId, link.conversationId);
          onShowMessage();
        }}
        className="rounded-sm py-1 text-left font-medium underline underline-offset-2 outline-none [overflow-wrap:anywhere] focus-visible:ring-2 focus-visible:ring-ring max-md:min-h-11"
      >
        {link.text || "A message without text"}
      </button>
    ) : (
      <span className="[overflow-wrap:anywhere]">{link.text} (replaced by a later message)</span>
    );
  const { created, lastChanged, changedSince, editsKnown, complete } = origin;
  return (
    <dl className="space-y-3 [&_dt]:text-xs [&_dt]:text-muted-foreground">
      <div>
        <dt>Created by</dt>
        <dd>{created ? message(created) : "No chat message was found. It can come from you, a template, an import or a restored checkpoint."}</dd>
      </div>
      <div>
        <dt>Last changed by</dt>
        <dd>
          {lastChanged ? message(lastChanged) : complete ? "No chat message was found." : "Not found in the latest replies. Older ones were not searched."}
          {changedSince && <p>Changed since, by hand or by another action.</p>}
          {lastChanged && !changedSince && !editsKnown && <p>Whether it was edited by hand since then is not known.</p>}
        </dd>
      </div>
    </dl>
  );
};

/** Which message made a file and which one changed it last. */
export const FileOrigin = ({ projectId, fileId, name, onShowChat }: FileOriginProps) => {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        aria-label={`Where ${name} came from`}
        title="Where it came from"
        className="grid h-full min-h-7 w-8 shrink-0 place-items-center rounded-md text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring data-[state=open]:text-foreground max-md:min-h-11 max-md:w-11"
      >
        <HistoryIcon aria-hidden="true" className="size-3.5" />
      </PopoverTrigger>
      <PopoverContent align="end" aria-label={`Where ${name} came from`} className="text-[13px]">
        <OriginText
          projectId={projectId}
          fileId={fileId}
          onShowMessage={() => {
            setOpen(false);
            onShowChat();
          }}
        />
      </PopoverContent>
    </Popover>
  );
};
