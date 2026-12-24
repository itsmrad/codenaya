"use client";

import { BookOpenIcon } from "lucide-react";
import { useId } from "react";

import { LANDSCAPE_TITLE, LandscapePage } from "@/components/cover-landscape";
import { Glyph } from "@/components/glyph/glyph";
import { Button } from "@/components/ui/button";
import { useActiveRun, useConversations, useMessages } from "@/features/conversations/hooks/use-conversations";
import { useFiles } from "@/features/projects/hooks/use-files";
import { useCommandPalette } from "@/lib/command-palette";

import { useEditor } from "../hooks/use-editor";
import { recentlyChangedFiles } from "../recently-changed";
import { Id } from "../../../../convex/_generated/dataModel";

const ACTION = "gap-[7px] rounded-sm px-3 text-[13.5px] font-semibold max-md:h-11";

/**
 * The editor with no file open (#315): next steps instead of a dead end. The
 * files the last run wrote and the root README open in a tab, and "Open preview" runs the same action as the
 * Preview tab (registered for the command palette by ProjectIdView).
 */
export const EditorEmptyState = ({ projectId }: { projectId: Id<"projects"> }) => {
  const files = useFiles(projectId);
  const { openFile } = useEditor(projectId);
  const showPreview = useCommandPalette((state) => state.commands["show-preview"]);
  // The run in progress, else the newest conversation's last one: the steps the chat card shows.
  const activeRun = useActiveRun(projectId);
  const conversations = useConversations(projectId);
  const messages = useMessages(conversations?.[0]?._id ?? null);
  // Render the section only once messages have loaded, so it doesn't push the buttons down.
  const lastSteps = activeRun?.steps.length
    ? activeRun.steps
    : messages?.findLast((message) => message.role === "assistant" && !message.aside && message.steps?.length)?.steps;
  const recent = recentlyChangedFiles((messages && lastSteps) ?? [], files ?? []);
  const recentLabelId = useId();
  const readme = files?.find(
    (file) => file.type === "file" && !file.parentId && file.name.toLowerCase() === "readme.md",
  );

  // Not before the files are in: the tabs of the last visit open with them.
  if (!files) return null;

  return (
    <LandscapePage seed={projectId}>
      <div className="min-w-0">
        <p className={LANDSCAPE_TITLE}>Nothing here yet</p>
        <p className="mt-1.5 text-[15px] leading-[22px] text-muted-foreground">
          Files open here. Pick one <span className="max-md:hidden">on the left</span><span className="md:hidden">above</span>
          {files.length === 0 && " once the first ones are written"}.
        </p>
        {recent.length > 0 && (
          <div className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-2">
            <p id={recentLabelId} className="text-[13.5px] text-muted-foreground">Recently changed</p>
            <ul aria-labelledby={recentLabelId} className="flex min-w-0 flex-wrap gap-1.5">
              {recent.map(({ file, path }) => (
                <li key={file._id} className="min-w-0">
                  <Button
                    variant="secondary"
                    size="sm"
                    title={path}
                    aria-label={path}
                    className="h-7 max-w-full rounded-[6px] px-2 font-mono text-xs font-normal max-md:h-11"
                    onClick={() => openFile(file._id, { pinned: true })}
                  >
                    <span className="max-w-[16rem] truncate">{file.name}</span>
                  </Button>
                </li>
              ))}
            </ul>
          </div>
        )}
        <div className="mt-4 flex flex-wrap gap-2">
          {showPreview && (
            <Button variant="outline" size="sm" className={ACTION} onClick={showPreview}>
              <Glyph name="preview" size={15} />
              Open preview
            </Button>
          )}
          {readme && (
            <Button variant="outline" size="sm" className={ACTION} onClick={() => openFile(readme._id, { pinned: true })}>
              <BookOpenIcon />
              Open README.md
            </Button>
          )}
        </div>
      </div>
    </LandscapePage>
  );
};
