"use client";

import { useState } from "react";

import { LineDelta } from "@/features/conversations/components/run-diff-dialog";
import { cn } from "@/lib/utils";
import type { GithubFileChange } from "../utils/github-files";

const LABEL = { added: "Added", modified: "Modified", deleted: "Deleted" } as const;

const lineClass = (line: string) =>
  line.startsWith("@@") ? "bg-muted text-muted-foreground"
    : line.startsWith("+") ? "bg-success-surface text-success"
    : line.startsWith("-") ? "bg-destructive/10 text-destructive"
    : undefined;

const FileChange = ({ file }: { file: GithubFileChange }) => {
  const [open, setOpen] = useState(false);
  return (
    <li>
      <details onToggle={(event) => setOpen(event.currentTarget.open)}>
        <summary className="flex cursor-pointer items-center gap-2 rounded-md px-3 py-2 text-xs hover:bg-accent/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
          <span title={LABEL[file.status]} className={cn("shrink-0 font-mono", file.status === "deleted" ? "text-destructive" : "text-brand-text")}>
            <span aria-hidden="true">{LABEL[file.status][0]}</span>
            <span className="sr-only">{LABEL[file.status]}</span>
          </span>
          <span className="min-w-0 flex-1 truncate font-mono" title={file.path}>
            {file.previousPath ? `${file.previousPath} → ${file.path}` : file.path}
          </span>
          <span className="shrink-0 text-[11px]"><LineDelta change={{ binary: false, tooLarge: false, ...file }} /></span>
        </summary>
        {/* Drawn once opened: a pull request can have thousands of lines. */}
        {open && (file.patch === null ? (
          <p className="px-3 py-4 text-xs text-muted-foreground">
            {file.additions + file.deletions === 0 ? "No changed lines to show." : "This change is too large to show here. Open it on GitHub."}
          </p>
        ) : (
          <pre tabIndex={0} aria-label={`Changes in ${file.path}`} className="my-1 max-h-96 overflow-auto rounded-md border font-mono text-[11px] leading-relaxed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            <code className="block w-max min-w-full py-1">
              {file.patch.split("\n").map((line, index) => (
                <span key={index} className={cn("block px-3", lineClass(line))}>{line || " "}</span>
              ))}
            </code>
          </pre>
        ))}
      </details>
    </li>
  );
};

/** The files of a commit or pull request, each opening to its changed lines. `total` may be more than the ones listed. */
export const GithubFileChanges = ({ files, total }: { files: GithubFileChange[]; total: number }) =>
  files.length === 0 ? <p className="px-3 py-5 text-xs text-muted-foreground">No files changed.</p> : (
    <>
      <ul aria-label="Changed files" className="space-y-0.5">
        {files.map((file) => <FileChange key={file.path} file={file} />)}
      </ul>
      {total > files.length && (
        <p className="px-3 py-3 text-xs text-muted-foreground">and {total - files.length} more on GitHub</p>
      )}
    </>
  );
