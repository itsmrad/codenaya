import { type ComponentProps, useState } from "react";
import type { StateCommand } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import {
  BoldIcon,
  CodeIcon,
  HeadingIcon,
  ItalicIcon,
  LinkIcon,
  ListIcon,
  ListOrderedIcon,
  ListTodoIcon,
  type LucideIcon,
  QuoteIcon,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import { SkillMarkdown } from "@/features/skills/components/skill-markdown";

import { useEditorSession } from "../hooks/use-editor-session";
import { insertLink, splitFrontMatter, toggleLines, toggleMark } from "../markdown";
import { FileEditor } from "./file-editor";

const TOOLS: { label: string; icon: LucideIcon; command: StateCommand }[] = [
  { label: "Heading", icon: HeadingIcon, command: toggleLines("heading") },
  { label: "Bold", icon: BoldIcon, command: toggleMark("**") },
  { label: "Italic", icon: ItalicIcon, command: toggleMark("_") },
  { label: "Code", icon: CodeIcon, command: toggleMark("`") },
  { label: "Link", icon: LinkIcon, command: insertLink },
  { label: "Bulleted list", icon: ListIcon, command: toggleLines("bullet") },
  { label: "Numbered list", icon: ListOrderedIcon, command: toggleLines("number") },
  { label: "Checklist", icon: ListTodoIcon, command: toggleLines("task") },
  { label: "Quote", icon: QuoteIcon, command: toggleLines("quote") },
];

/**
 * A Markdown file: formatted to read, or as plain text with a toolbar to
 * write. The text is the only thing that is ever saved, so a file keeps
 * every line nobody touched.
 */
export const MarkdownEditor = ({ file, sessions, onComment }: ComponentProps<typeof FileEditor>) => {
  const { state } = useEditorSession(file, sessions);
  // An empty document is there to be written.
  const [writing, setWriting] = useState(() => state.content.trim() === "");
  const [view, setView] = useState<EditorView | null>(null);
  // The choice between two versions, and a failed save, are shown with the text.
  const attention = state.conflict || Boolean(state.error);
  const { frontMatter, body } = splitFrontMatter(state.content);

  if (!writing && !attention) {
    return (
      <div className="flex h-full min-h-0 flex-col">
        <div className="flex justify-end border-b px-3 py-1.5">
          <Button size="sm" variant="outline" className="pointer-coarse:h-11" onClick={() => setWriting(true)}>Edit text</Button>
        </div>
        <div className="min-h-0 flex-1 overflow-auto">
          <article aria-label={file.name} className="mx-auto max-w-3xl space-y-6 px-6 py-8 [overflow-wrap:anywhere]">
            {frontMatter !== null && (
              <pre aria-label="Document settings" className="overflow-x-auto rounded-md bg-muted p-3 font-mono text-xs">{frontMatter}</pre>
            )}
            <SkillMarkdown>{body}</SkillMarkdown>
          </article>
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-center gap-2 border-b px-3 py-1.5">
        <div role="group" aria-label="Formatting" className="flex min-w-0 flex-1 gap-0.5 overflow-x-auto p-0.5">
          {TOOLS.map(({ label, icon: Icon, command }) => (
            <Button
              key={label}
              size="icon-sm"
              variant="ghost"
              className="shrink-0 pointer-coarse:size-11"
              aria-label={label}
              title={label}
              disabled={!view}
              onClick={() => {
                if (!view) return;
                command(view);
                view.focus();
              }}
            >
              <Icon />
            </Button>
          ))}
        </div>
        {!attention && (
          <Button size="sm" variant="outline" className="shrink-0 pointer-coarse:h-11" onClick={() => setWriting(false)}>Show formatted</Button>
        )}
      </div>
      <div className="min-h-0 flex-1">
        <FileEditor file={file} sessions={sessions} onComment={onComment} onView={setView} />
      </div>
    </div>
  );
};
