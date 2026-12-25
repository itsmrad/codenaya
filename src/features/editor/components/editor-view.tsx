"use client";

import { useState } from "react";

import { useFile, useFilePath } from "@/features/projects/hooks/use-files";

import { FileEditor } from "./file-editor";
import { FilePreview } from "./file-preview";
import { type CommentTarget, LineComments } from "./line-comments";
import { MarkdownEditor } from "./markdown-editor";
import { previewKind, UNDISPLAYABLE } from "./preview-kind";
import { getProjectSessions } from "../editor-session";
import { EditorEmptyState } from "./editor-empty-state";
import { useEditor } from "../hooks/use-editor";
import { TopNavigation } from "./top-navigation";
import { FileBreadcrumbs } from "./file-breadcrumbs";
import { Id } from "../../../../convex/_generated/dataModel";
import { AlertTriangleIcon } from "lucide-react";

export const EditorView = ({ projectId }: { projectId: Id<"projects"> }) => {
  const { activeTabId } = useEditor(projectId);
  const activeFile = useFile(activeTabId);
  const activePath = useFilePath(activeTabId)?.map(({ name }) => name).join("/");
  const [commentTarget, setCommentTarget] = useState<CommentTarget | null>(null);
  // Keep drafts across tab switches and remounts, including conflicts awaiting the user's choice.
  const sessions = getProjectSessions(projectId);

  const kind = activeFile ? previewKind(activeFile.name) : null;
  const showPreview = Boolean(
    activeFile && kind && (kind === "table" || activeFile.storageId || activeFile.name.toLowerCase().endsWith(".svg")),
  );
  const isActiveFileBinary = Boolean(activeFile && activeFile.storageId && !showPreview);
  const isActiveFileText = Boolean(activeFile && !activeFile.storageId && !showPreview);
  const TextEditor = kind === "markdown" ? MarkdownEditor : FileEditor;

  return (
    <div className="h-full flex flex-col">
      <div className="flex shrink-0 items-center">
        <TopNavigation projectId={projectId} />
      </div>
      {activeTabId && <FileBreadcrumbs projectId={projectId} />}
      <div className="flex-1 min-h-0 bg-background">
        {(!activeTabId || activeFile === null) && <EditorEmptyState projectId={projectId} />}
        {isActiveFileText && activeFile && (
          <TextEditor
            key={activeFile._id}
            file={activeFile}
            sessions={sessions}
            onComment={(content, lines) => {
              if (activePath) setCommentTarget({ path: activePath, content, ...lines });
            }}
          />
        )}
        {showPreview && activeFile && (
          <FilePreview key={activeFile._id} file={activeFile} sessions={sessions} />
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
      <LineComments projectId={projectId} target={commentTarget} onTargetChange={setCommentTarget} />
    </div>
  );
};
