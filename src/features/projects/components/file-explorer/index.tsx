import { useEffect, useRef, useContext, useState } from "react"
import { ChevronRightIcon, CopyMinusIcon, FilePlusCornerIcon, FolderPlusIcon, UploadIcon } from "lucide-react"

import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import { ScrollArea } from "@/components/ui/scroll-area"
import { toast } from "sonner"
import { convexErrorMessage } from "@/lib/convex-error"

import { useProject } from "../../hooks/use-projects"
import { Id } from "../../../../../convex/_generated/dataModel"
import { 
  useCreateFile,
  useCreateFolder,
  useFolderContents
} from "../../hooks/use-files"
import { useEditor } from "@/features/editor/hooks/use-editor";
import { CreateInput } from "./create-input"
import { LoadingRow } from "./loading-row"
import { Tree } from "./tree"
import { entryFocusKey, createEntryFocusRequest, focusEntryWhenMounted, ExplorerFocusContext, useExplorerFocusController, useExplorerFocusTarget } from "./focus"
import type { FileUploads } from "../../hooks/use-file-upload"
import { filesFromDrop, filesFromPicker } from "./upload-drop"
import { UploadTargetContext } from "./upload-context"

const HEADER_ICON = "size-6 rounded-[6px] text-muted-foreground max-md:size-10";

type FileExplorerProps = {
  projectId: Id<"projects">;
  /** From `useFileUpload` in the project view, which outlives this explorer. */
  upload: FileUploads["upload"];
};

export const FileExplorer = ({ projectId, upload }: FileExplorerProps) => {
  const focus = useExplorerFocusController();
  return (
    <ExplorerFocusContext.Provider value={focus}>
      <FileExplorerContents projectId={projectId} upload={upload} />
    </ExplorerFocusContext.Provider>
  );
};

const FileExplorerContents = ({ projectId, upload }: FileExplorerProps) => {
  const { requestFocus } = useContext(ExplorerFocusContext)!;
  const createButtonRef = useExplorerFocusTarget(null);
  const createFocus = useRef<AbortController | null>(null);
  useEffect(() => () => createFocus.current?.abort(), []);
  const [isOpen, setIsOpen] = useState(true);
  const [collapseKey, setCollapseKey] = useState(0);
  const [creating, setCreating] = useState<"file" | "folder" | null>(
    null
  );
  const [dropActive, setDropActive] = useState(false);
  const pickerRef = useRef<HTMLInputElement>(null);
  const pickParent = useRef<Id<"files"> | undefined>(undefined);

  const pickFiles = (parentId?: Id<"files">) => {
    pickParent.current = parentId;
    pickerRef.current?.click();
  };

  const dropFiles = async (data: DataTransfer, parentId?: Id<"files">) => {
    try {
      const { files, foldersSkipped } = await filesFromDrop(data);
      if (foldersSkipped) toast.error("Only files can be uploaded. Open the folder and drop the files inside.");
      if (files.length === 0) toast("No files found in that folder");
      await upload(files, parentId);
    } catch {
      toast.error("Couldn't read the dropped files. Try again, or use Upload files.");
    }
  };

  const { openFile } = useEditor(projectId);
  const project = useProject(projectId);
  const rootFiles = useFolderContents({
    projectId,
    enabled: isOpen,
  });

  const createFile = useCreateFile();
  const createFolder = useCreateFolder();
  const handleCreate = async (name: string, restoreFocus: boolean) => {
    const focusRequest = createEntryFocusRequest(restoreFocus);
    createFocus.current = focusRequest;
    const createType = creating;
    setCreating(null);

    // Validate against siblings in rootFiles
    if (rootFiles) {
      const exists = rootFiles.some(
        (f) => f.name === name && f.type === createType
      );
      if (exists) {
        if (!focusRequest.signal.aborted) requestFocus(null);
        toast.error(createType === "file" ? "File already exists" : "Folder already exists");
        return;
      }
    }

    try {
      if (createType === "file") {
        const fileId = await createFile({
          projectId,
          name,
          content: "",
          parentId: undefined,
        });
        // Open the confirmed id, never the optimistic one (#266).
        if (fileId) openFile(fileId, { pinned: false });
        focusEntryWhenMounted(entryFocusKey(undefined, name), { signal: focusRequest.signal });
      } else if (createType === "folder") {
        await createFolder({
          projectId,
          name,
          parentId: undefined,
        });
        focusEntryWhenMounted(entryFocusKey(undefined, name), { signal: focusRequest.signal });
      }
    } catch (error) {
      if (!focusRequest.signal.aborted) requestFocus(null);
      toast.error(convexErrorMessage(error, `Couldn't create the ${createType}`));
    }
  };

  return (
    <UploadTargetContext.Provider value={{ pickFiles, dropFiles }}>
    <div
      data-testid="file-explorer"
      // Over a folder only that folder is marked: it is where the files go.
      className={cn(
        "h-full bg-background flex flex-col",
        dropActive && "not-has-[[data-drop-target]]:ring-2 ring-inset ring-ring not-has-[[data-drop-target]]:bg-accent/20",
      )}
      onDragEnter={(event) => {
        if (![...event.dataTransfer.types].includes("Files")) return;
        event.preventDefault();
        setDropActive(true);
      }}
      onDragOver={(event) => {
        if (![...event.dataTransfer.types].includes("Files")) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = "copy";
      }}
      onDragLeave={(event) => {
        if (event.currentTarget.contains(event.relatedTarget as Node)) return;
        setDropActive(false);
      }}
      // Capture: a folder row handles its own drop and stops it there.
      onDropCapture={() => setDropActive(false)}
      onDrop={(event) => {
        if (![...event.dataTransfer.types].includes("Files")) return;
        event.preventDefault();
        void dropFiles(event.dataTransfer, undefined);
      }}
    >
      <input
        ref={pickerRef}
        type="file"
        multiple
        className="hidden"
        onChange={(event) => {
          const list = event.target.files;
          if (list?.length) void upload(filesFromPicker(list), pickParent.current);
          event.target.value = "";
        }}
      />
      {/* The actions stand beside a name that leaves them room. Beside a longer one they wrap out of
          sight, and lie over it on hover or focus, so the name never loses width to them. An empty
          project keeps them in sight: its text points to them. */}
      <div className={cn("group/project relative flex h-11 shrink-0 items-center overflow-clip pr-1.5 pl-2.5 md:h-[34px]", rootFiles?.length !== 0 && "md:flex-wrap")}>
        <button
          type="button"
          aria-expanded={isOpen}
          onClick={() => setIsOpen((value) => !value)}
          className="flex h-full min-w-0 flex-auto items-center gap-1 rounded text-left outline-none focus-visible:ring-1 focus-visible:ring-ring max-md:flex-1 md:max-w-full"
        >
          <ChevronRightIcon
            className={cn("size-3.5 shrink-0 text-muted-foreground transition-transform duration-200 motion-reduce:transition-none", isOpen && "rotate-90")}
          />
          <p className="truncate text-[13px] font-semibold" title={project?.name}>
            {project?.name ?? "Loading..."}
          </p>
        </button>
        <div data-explorer-actions className="flex h-full shrink-0 items-center gap-1 bg-background md:group-focus-within/project:absolute md:group-focus-within/project:right-1.5 md:group-hover/project:absolute md:group-hover/project:right-1.5 md:[@media(hover:none)]:absolute md:[@media(hover:none)]:right-1.5">
          {/* At rest it is one see-through pixel, not hidden: screen readers still find it. */}
          <Button
            onClick={() => {
              setIsOpen(true);
              pickFiles(undefined);
            }}
            variant="ghost"
            size="icon"
            className={cn(HEADER_ICON, "md:not-group-hover/project:not-group-focus-within/project:[@media(hover:hover)]:-mr-[5px] md:not-group-hover/project:not-group-focus-within/project:[@media(hover:hover)]:w-px md:not-group-hover/project:not-group-focus-within/project:[@media(hover:hover)]:opacity-0")}
            aria-label="Upload files"
          >
            <UploadIcon className="size-[15px]" />
          </Button>
          <Button
            ref={createButtonRef}
            onClick={() => {
              setIsOpen(true);
              setCreating("file");
            }}
            variant="ghost"
            size="icon"
            className={HEADER_ICON}
            aria-label="Create file"
          >
            <FilePlusCornerIcon className="size-[15px]" />
          </Button>
          <Button
            onClick={() => {
              setIsOpen(true);
              setCreating("folder");
            }}
            variant="ghost"
            size="icon"
            className={HEADER_ICON}
            aria-label="Create folder"
          >
            <FolderPlusIcon className="size-[15px]" />
          </Button>
          <Button
            onClick={() => {
              setCollapseKey((prev) => prev + 1);
            }}
            variant="ghost"
            size="icon"
            className={HEADER_ICON}
            aria-label="Collapse all"
          >
            <CopyMinusIcon className="size-[15px]" />
          </Button>
        </div>
      </div>
      {/* Radix wraps the list in a `display: table` box that grows to the longest name. */}
      <ScrollArea className="min-h-0 flex-1 [&_[data-slot=scroll-area-viewport]>div]:!block">
        {isOpen && (
          <div className="px-2 pb-2">
            {rootFiles === undefined && <LoadingRow level={0} />}
            {creating && (
              <CreateInput
                type={creating}
                level={0}
                onSubmit={handleCreate}
                onCancel={(restoreFocus) => { setCreating(null); if (restoreFocus) requestFocus(null); }}
              />
            )}
            {rootFiles?.length === 0 && !creating && (
              <p role="status" className="px-2.5 py-1 text-[13.5px] leading-5 text-muted-foreground">
                No files yet. Use Create file above.
              </p>
            )}
            {rootFiles?.map((item) => (
              <Tree
                key={`${item._id}-${collapseKey}`}
                item={item}
                siblings={rootFiles}
                level={0}
                projectId={projectId}
              />
            ))}
          </div>
        )}
      </ScrollArea>
    </div>
    </UploadTargetContext.Provider>
  )
}