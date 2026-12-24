import { useFile } from "@/features/projects/hooks/use-files";

import { FileEditor } from "./file-editor";
import { FilePreview } from "./file-preview";
import { previewKind } from "./preview-kind";
import { getProjectSessions } from "../editor-session";
import { EditorEmptyState } from "./editor-empty-state";
import { useEditor } from "../hooks/use-editor";
import { TopNavigation } from "./top-navigation";
import { FileBreadcrumbs } from "./file-breadcrumbs";
import { Id } from "../../../../convex/_generated/dataModel";
import { AlertTriangleIcon } from "lucide-react";

const UNDISPLAYABLE =
  "The file is not displayed in the text editor because it is either binary or uses an unsupported text encoding.";

export const EditorView = ({ projectId }: { projectId: Id<"projects"> }) => {
  const { activeTabId } = useEditor(projectId);
  const activeFile = useFile(activeTabId);
  // Keep drafts across tab switches and remounts, including conflicts awaiting the user's choice.
  const sessions = getProjectSessions(projectId);

  const kind = activeFile ? previewKind(activeFile.name) : null;
  const showPreview = Boolean(
    activeFile && kind && (kind === "table" || activeFile.storageId || activeFile.name.toLowerCase().endsWith(".svg")),
  );
  const isActiveFileBinary = Boolean(activeFile && activeFile.storageId && !showPreview);
  const isActiveFileText = Boolean(activeFile && !activeFile.storageId && !showPreview);

  return (
    <div className="h-full flex flex-col">
      <div className="flex items-center">
        <TopNavigation projectId={projectId} />
      </div>
      {activeTabId && <FileBreadcrumbs projectId={projectId} />}
      <div className="flex-1 min-h-0 bg-background">
        {!activeFile && <EditorEmptyState projectId={projectId} />}
        {isActiveFileText && activeFile && (
          <FileEditor key={activeFile._id} file={activeFile} sessions={sessions} />
        )}
        {showPreview && activeFile && (
          <FilePreview key={activeFile._id} file={activeFile} projectId={projectId} sessions={sessions} />
        )}
        {isActiveFileBinary && (
          <div className="size-full flex items-center justify-center">
            <div className="flex flex-col items-center gap-2.5 max-w-md text-center">
              <AlertTriangleIcon className="size-10 text-warning" />
              <p className="text-sm">{UNDISPLAYABLE}</p>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
