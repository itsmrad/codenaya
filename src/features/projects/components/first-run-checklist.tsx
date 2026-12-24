"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { useQuery } from "convex/react";
import { useUser } from "@clerk/nextjs";
import { ChevronDownIcon, ChevronRightIcon, XIcon } from "lucide-react";

import { Glyph } from "@/components/glyph/glyph";
import { ACCOUNT_SETTINGS_URL, AI_PROVIDERS_SETTINGS_URL } from "@/features/settings/nav";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import { Doc } from "../../../../convex/_generated/dataModel";
import {
  dismissFirstRun,
  getFirstRunProgress,
  hasOpenedPreview,
  isFirstRunDismissed,
  type FirstRunStep,
} from "../utils/first-run";

// The storage flags only change through this tab, so dismissing notifies here.
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

interface FirstRunChecklistProps {
  projects: Doc<"projects">[] | undefined;
  onNewProject: () => void;
}

/**
 * "Get started" on the dashboard: five steps whose state comes from the
 * user's real data. Hidden once every step is done or the user dismisses it.
 * Once the user has a project it starts as one line that expands.
 */
export const FirstRunChecklist = ({ projects, onNewProject }: FirstRunChecklistProps) => {
  const { user } = useUser();
  const userId = user?.id;
  // Null on the server and until Clerk loads, so nothing flashes.
  const dismissed = useSyncExternalStore(
    subscribe,
    () => (userId ? isFirstRunDismissed(userId) : null),
    () => null,
  );
  const previewOpened = useSyncExternalStore(subscribe, hasOpenedPreview, () => false);
  const [expanded, setExpanded] = useState(false);
  const headingRef = useRef<HTMLHeadingElement>(null);

  // Expanding unmounts the focused pill; keep keyboard focus on the card.
  useEffect(() => {
    if (expanded) headingRef.current?.focus();
  }, [expanded]);

  const active = dismissed === false;
  const aiKeys = useQuery(api.aiProviders.list, active ? {} : "skip");
  const skills = useQuery(api.skills.listLibrary, active ? {} : "skip");
  const published = useQuery(api.showcase.getMyPublished, active ? {} : "skip");

  if (!active || !user || !projects || !aiKeys || !skills || !published) return null;

  const progress = getFirstRunProgress({
    projects,
    published,
    aiKeyCount: aiKeys.length,
    skillCount: skills.length,
    githubConnected: user.externalAccounts.some((account) => account.provider === "github"),
    previewOpened,
  });
  const doneCount = Object.values(progress).filter(Boolean).length;
  if (doneCount === Object.keys(progress).length) return null;

  const latestProject = projects[0] ? `/projects/${projects[0]._id}` : null;
  const steps: { id: FirstRunStep; label: string; href?: string | null; onClick?: () => void }[] = [
    { id: "createProject", label: "Create your first app", onClick: onNewProject },
    {
      id: "openPreview",
      label: "Open the preview",
      href: latestProject && `${latestProject}?view=preview`,
    },
    { id: "connectGithub", label: "Connect GitHub", href: ACCOUNT_SETTINGS_URL },
    { id: "addKeyOrSkill", label: "Add an AI key or a skill", href: AI_PROVIDERS_SETTINGS_URL },
    { id: "ship", label: "Publish or export to GitHub", href: latestProject },
  ];

  const line = (
    <button
      onClick={() => setExpanded(true)}
      className="group flex h-9 w-fit items-center gap-2 rounded-lg text-sm text-muted-foreground transition-colors outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
    >
      <span className="sr-only">Getting started:</span>
      Setup, {doneCount} of {steps.length} done
      <ChevronDownIcon aria-hidden className="size-3.5" />
    </button>
  );

  const handleDismiss = () => {
    dismissFirstRun(user.id);
    listeners.forEach((listener) => listener());
  };

  const list = (
    <section aria-labelledby="first-run-heading">
      <div className="flex items-center gap-3">
        <h2 id="first-run-heading" ref={headingRef} tabIndex={-1} className="text-xl font-semibold tracking-[-0.02em] outline-none">
          Get started
        </h2>
        <p className="shrink-0 text-sm text-muted-foreground">
          {doneCount} of {steps.length} done
        </p>
        <button
          onClick={handleDismiss}
          aria-label="Dismiss getting started checklist"
          className="ml-auto grid size-8 shrink-0 place-items-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
        >
          <XIcon className="size-4" />
        </button>
      </div>

      <ol className={cn("mt-3 -ml-3 flex flex-wrap gap-x-2 max-sm:flex-col", projects.length === 1 && "lg:flex-col")}>
        {steps.map((step) => {
          const done = progress[step.id];
          const actionable = !done && Boolean(step.onClick || step.href);
          const content = (
            <>
              <Glyph name={done ? "done" : "stopped"} size={15} className={cn("shrink-0", done ? "text-success" : "text-muted-foreground")} />
              <span className={done ? "text-muted-foreground" : "text-foreground"}>{step.label}</span>
              {actionable && (
                <ChevronRightIcon
                  aria-hidden
                  className="size-3.5 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5"
                />
              )}
            </>
          );
          const className = "group flex h-11 items-center gap-2.5 rounded-lg px-3 text-left text-sm font-medium transition-colors";
          const interactive = `${className} hover:bg-muted`;

          return (
            <li key={step.id} data-done={done}>
              {done ? (
                <div className={className}>
                  {content}
                  <span className="sr-only">(done)</span>
                </div>
              ) : step.onClick ? (
                <button onClick={step.onClick} className={interactive}>
                  {content}
                </button>
              ) : step.href ? (
                <Link href={step.href} className={interactive}>
                  {content}
                </Link>
              ) : (
                <div className={className}>{content}</div>
              )}
            </li>
          );
        })}
      </ol>
    </section>
  );

  if (projects.length === 0 || expanded) return list;
  // Beside a lone project on wide screens the steps stand open; otherwise they are one line.
  if (projects.length > 1) return line;
  return (
    <>
      <div className="lg:hidden">{line}</div>
      <div className="max-lg:hidden">{list}</div>
    </>
  );
};
