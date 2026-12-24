"use client";

import { useId, useState } from "react";
import { ChevronRightIcon, RocketIcon, XIcon } from "lucide-react";
import { FaGithub } from "react-icons/fa";

import { useCommandPalette } from "@/lib/command-palette";

const dismissedKey = (projectId: string) => `codenaya:ship-card-dismissed:${projectId}`;

const isDismissed = (projectId: string) => {
  try {
    return localStorage.getItem(dismissedKey(projectId)) === "1";
  } catch {
    return false;
  }
};

const ROW =
  "group grid w-full grid-cols-[36px_1fr_16px] items-center gap-3 border-t border-border bg-transparent px-4 py-3 text-left outline-hidden hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring last:rounded-b-[13px]";

const TILE =
  "grid size-9 place-items-center rounded-[10px] border border-border bg-muted";

const CHEVRON =
  "size-4 text-muted-foreground transition-[transform,color] duration-150 group-hover:translate-x-[3px] group-hover:text-foreground motion-reduce:transition-none motion-reduce:group-hover:translate-x-0";

/**
 * Under the reply that ended a project's first build (#341): one nudge to
 * share the app. It opens the IDE's own publish dialog and export popover,
 * whose commands are only registered while the project is not published or
 * exported yet, so the card goes away once either is done, or once dismissed.
 */
export const ShipCard = ({ projectId }: { projectId: string }) => {
  const publish = useCommandPalette((state) => state.commands.publish);
  const exportToGithub = useCommandPalette((state) => state.commands["export-github"]);
  const [dismissed, setDismissed] = useState(() => isDismissed(projectId));
  const publishTitleId = useId();
  const publishDescId = useId();
  const exportTitleId = useId();
  const exportDescId = useId();
  if (dismissed || !publish || !exportToGithub) return null;

  const dismiss = () => {
    setDismissed(true);
    try {
      localStorage.setItem(dismissedKey(projectId), "1");
    } catch {
      // Best-effort: without storage it comes back on reload.
    }
  };

  return (
    <div
      role="group"
      aria-label="Share your app"
      className="rounded-[14px] border border-border bg-card"
    >
      <div className="flex items-center justify-between py-2.5 pr-2.5 pl-4">
        <p className="text-sm font-semibold">Your app is running</p>
        <button
          type="button"
          aria-label="Dismiss"
          onClick={dismiss}
          className="relative grid size-7 place-items-center rounded-lg text-muted-foreground outline-hidden hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring max-md:before:absolute max-md:before:-inset-2 max-md:before:content-['']"
        >
          <XIcon className="size-3.5" />
        </button>
      </div>
      <button
        type="button"
        aria-labelledby={publishTitleId}
        aria-describedby={publishDescId}
        onClick={publish}
        className={ROW}
      >
        <span className={TILE}>
          <RocketIcon className="size-4" />
        </span>
        <span>
          <strong id={publishTitleId} className="block text-sm font-medium">
            Publish to showcase
          </strong>
          <span id={publishDescId} className="text-[13px] text-muted-foreground">
            Give it a page you can share
          </span>
        </span>
        <ChevronRightIcon aria-hidden className={CHEVRON} />
      </button>
      <button
        type="button"
        aria-labelledby={exportTitleId}
        aria-describedby={exportDescId}
        onClick={exportToGithub}
        className={ROW}
      >
        <span className={TILE}>
          <FaGithub className="size-4" />
        </span>
        <span>
          <strong id={exportTitleId} className="block text-sm font-medium">
            Export to GitHub
          </strong>
          <span id={exportDescId} className="text-[13px] text-muted-foreground">
            Save the code to your account
          </span>
        </span>
        <ChevronRightIcon aria-hidden className={CHEVRON} />
      </button>
    </div>
  );
};
