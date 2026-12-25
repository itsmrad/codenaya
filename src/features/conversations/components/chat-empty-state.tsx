import type { ReactNode } from "react";
import { ArrowUpRightIcon, NetworkIcon } from "lucide-react";
import { FaGithub } from "react-icons/fa";

import { Button } from "@/components/ui/button";

import type { ChatStarters } from "../chat-starters";

interface ChatEmptyStateProps {
  starters: ChatStarters;
  onSelect: (prompt: string) => void;
  /** Opens the list of GitHub issues. Not offered in a project without files. */
  onStartFromTask?: () => void;
  /** Opens the dialog for a chat that leads others. Not offered in such a chat, or in a project without files. */
  onNewLead?: () => void;
  /** Shown above the intro, e.g. an instant template's "Make it mine" card (#362). */
  children?: ReactNode;
}

/** Start of a new conversation: the question, and prompts to send in one click. */
export const ChatEmptyState = ({ starters, onSelect, onStartFromTask, onNewLead, children }: ChatEmptyStateProps) => (
  <div className="flex flex-1 flex-col overflow-y-auto px-4 pt-6 pb-3.5">
    {/* Stands on the message box; an auto margin, so a short panel can still scroll to the top. */}
    <div className="mt-auto">{children}</div>
    <h2 className="text-[42px] leading-11 font-semibold tracking-[-0.04em] text-balance [overflow-wrap:anywhere] @max-[340px]:text-[34px] @max-[340px]:leading-9">
      {starters.title}
    </h2>
    <p className="mt-2.5 mb-4.5 text-sm text-muted-foreground">
      Codenaya edits your project files directly.
    </p>
    <ul role="list">
      {starters.suggestions.map((prompt) => (
        <li key={prompt} className="border-t">
          <button
            type="button"
            onClick={() => onSelect(prompt)}
            className="group flex min-h-12.5 w-full items-center justify-between gap-3.5 rounded-sm px-0.5 py-2 text-left text-[14.5px] leading-5 font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {prompt}
            <ArrowUpRightIcon
              aria-hidden
              className="size-4 shrink-0 text-muted-foreground transition-transform duration-150 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-foreground motion-reduce:transition-none"
            />
          </button>
        </li>
      ))}
    </ul>
    {(onStartFromTask || onNewLead) && (
      <div className="mt-3 flex flex-wrap gap-2">
        {onStartFromTask && (
          <Button variant="outline" size="sm" className="pointer-coarse:h-11" onClick={onStartFromTask}>
            <FaGithub aria-hidden />
            Start from a GitHub issue
          </Button>
        )}
        {onNewLead && (
          <Button variant="outline" size="sm" className="pointer-coarse:h-11" onClick={onNewLead}>
            <NetworkIcon aria-hidden />
            New lead chat
          </Button>
        )}
      </div>
    )}
  </div>
);
