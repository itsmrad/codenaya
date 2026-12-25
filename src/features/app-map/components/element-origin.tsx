import { XIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { buildPathIndex } from "@/features/conversations/agent-steps";
import { useChatElementAttached } from "@/features/conversations/store/chat-drafts";
import { useFiles } from "@/features/projects/hooks/use-files";
import type { PickedElement } from "@/features/sandbox-preview/utils/preview-bridge";

import type { Id } from "../../../../convex/_generated/dataModel";
import { FileOrigin } from "./file-origin";

export interface PickedSources {
  /** The element's key in the chat draft. */
  key: string;
  sources: NonNullable<PickedElement["sources"]>;
}

/** The files a picked preview element was made and used in, over the top of the preview, until the element leaves the message. */
export const ElementOrigin = ({
  projectId,
  picked: { key, sources },
  onOpenFile,
  onShowChat,
  onClose,
}: {
  projectId: Id<"projects">;
  picked: PickedSources;
  onOpenFile: (fileId: Id<"files">) => void;
  onShowChat: () => void;
  onClose: () => void;
}) => {
  const attached = useChatElementAttached(key);
  const rows = useFiles(projectId);
  if (!attached || !rows) return null;

  const pathOf = buildPathIndex(rows);
  const paths = rows.flatMap(({ _id, name, type }) => {
    const path = type === "file" && pathOf(_id);
    return path ? [{ id: _id, name, path }] : [];
  });
  // The page can name anything, so only the project's own files count. React 18 names them from
  // the disk's root, so the longest path that fits is the file.
  const find = (named: string) =>
    paths.filter(({ path }) => named.endsWith(`/${path}`)).sort((a, b) => b.path.length - a.path.length)[0];
  const [first, ...others] = sources.files.map(find);
  const made = sources.own ? first : undefined;
  const used = (sources.own ? others : [first, ...others]).find((file) => file && file !== made);
  if (!made && !used) return null;

  const link = (label: string, file: (typeof paths)[number]) => (
    <span className="flex min-w-0 items-center">
      <span className="shrink-0 text-muted-foreground">{label}&nbsp;</span>
      <button
        type="button"
        title={file.path}
        aria-label={`Open ${file.name} in Code`}
        onClick={() => onOpenFile(file.id)}
        className="min-w-0 truncate rounded-sm font-medium underline underline-offset-2 outline-none focus-visible:ring-2 focus-visible:ring-ring max-md:min-h-11"
      >
        {file.name}
      </button>
      <FileOrigin projectId={projectId} fileId={file.id} name={file.name} onShowChat={onShowChat} />
    </span>
  );
  return (
    <div
      role="group"
      aria-label="Files of the selected element"
      className="absolute inset-x-0 top-0 z-40 flex h-9 items-center gap-1 border-b bg-background pl-3 text-[13px] max-md:h-11 max-md:gap-0 max-md:text-xs md:pl-4 md:pr-1"
    >
      {made && link("Made in", made)}
      {used && link(made ? "used in" : "Used in", used)}
      <Button size="icon-sm" variant="ghost" aria-label="Close" title="Close" onClick={onClose} className="ml-auto shrink-0 text-muted-foreground max-md:size-11">
        <XIcon aria-hidden="true" />
      </Button>
    </div>
  );
};
