import { useEffect } from "react";

import { ScrollArea, ScrollBar } from "@/components/ui/scroll-area"

import { useFile } from "@/features/projects/hooks/use-files";

import { useEditor } from "../hooks/use-editor";
import { Id } from "../../../../convex/_generated/dataModel";
import { cn } from "@/lib/utils";
import { Spinner } from "@/components/ui/spinner";
import { underlineTabClassName } from "@/components/ui/tabs";
import { XIcon } from "lucide-react";

const Tab = ({
  fileId,
  projectId,
}: {
  fileId: Id<"files">;
  projectId: Id<"projects">;
}) => {
  const file = useFile(fileId);
  const {
    activeTabId,
    previewTabId,
    setActiveTab,
    openFile,
    closeTab,
  } = useEditor(projectId);

  // Deleted while open (restore, agent, explorer, another browser tab).
  useEffect(() => {
    if (file === null) closeTab(fileId);
  }, [file, fileId, closeTab]);

  const isActive = activeTabId === fileId;
  const isPreview = previewTabId === fileId;
  const fileName = file?.name ?? "Loading...";

  return (
    <div className="group relative flex shrink-0 items-center text-[13.5px]">
      <button
        type="button"
        aria-current={isActive ? "true" : undefined}
        onClick={() => setActiveTab(fileId)}
        onDoubleClick={() => openFile(fileId, { pinned: true })}
        className={cn(underlineTabClassName, "gap-2 px-2.5 after:inset-x-2.5", !isActive && "font-medium", isPreview && "italic")}
      >
        {file === undefined && <Spinner className="text-ring" />}
        {fileName}
      </button>
      <button
        type="button"
        aria-label={`Close ${fileName}`}
        onClick={() => closeTab(fileId)}
        className={cn(
          "grid size-5 shrink-0 place-items-center rounded-md text-muted-foreground transition-opacity outline-none hover:text-foreground focus-visible:opacity-100 focus-visible:ring-1 focus-visible:ring-ring pointer-coarse:h-full pointer-coarse:w-9",
          isActive
            ? "mr-1 -ml-1.5 pointer-coarse:-ml-2.5"
            // Over the end of the name until it is needed, so the tabs stand close together.
            : "absolute right-0 bg-background opacity-0 group-hover:opacity-100 [@media(hover:none)]:static [@media(hover:none)]:-ml-2.5 [@media(hover:none)]:opacity-100"
        )}
      >
        <XIcon className="size-3.5" />
      </button>
    </div>
  );
};

export const TopNavigation = ({ 
  projectId
}: { 
  projectId: Id<"projects">
}) => {
  const { openTabs } = useEditor(projectId);

  if (openTabs.length === 0) return null;

  return (
    <ScrollArea className="min-w-0 flex-1">
      {/* Not a tablist: each file pairs a select button with a close button,
          and a tablist may only hold tabs (#265). */}
      <nav aria-label="Open files" className="flex h-11 border-b pl-[11px] md:h-[37px]">
        {openTabs.map((fileId) => (
          <Tab
            key={fileId}
            fileId={fileId}
            projectId={projectId}
          />
        ))}
      </nav>
      <ScrollBar orientation="horizontal" />
    </ScrollArea>
  );
};
