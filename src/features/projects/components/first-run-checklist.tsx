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
import { githubLink } from "../utils/github-link";

// The storage flags only change through this tab, so dismissing notifies here.
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

interface FirstRunChecklistProps {
  projects: Doc<"projects">[];
  /** Puts the user in the box where the first app is described. */
  onCreate: () => void;
}

/**
 * "Get started" on the dashboard: five steps whose state comes from the
 * user's real data. Shown from the first visit until every step is done or
 * the user dismisses it. It starts as one line that expands; before the first
 * project each step also says what it is for.
 */
export const FirstRunChecklist = ({ projects, onCreate }: FirstRunChecklistProps) => {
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
  const liveSite = useQuery(api.hosting.hasLiveSite, active ? {} : "skip");

  if (!active || !user || !aiKeys || !skills || !published || liveSite === undefined) return null;

  const github = githubLink(user.externalAccounts);
  const progress = getFirstRunProgress({
    projects,
    published,
    liveSite,
    aiKeyCount: aiKeys.length,
    skillCount: skills.length,
    githubConnected: github.connected,
    previewOpened,
  });
  const doneCount = Object.values(progress).filter(Boolean).length;
  if (doneCount === Object.keys(progress).length) return null;

  const firstVisit = projects.length === 0;
  // Null before the first app: the steps that need one can't be taken yet.
  const latestProject = firstVisit ? null : `/projects/${projects[0]._id}`;
  const steps: { id: FirstRunStep; label: string; hint: string; href: string | null }[] = [
    {
      id: "createProject",
      label: "Create your first app",
      hint: "Describe it in one or two sentences, or pick a template below.",
      href: latestProject,
    },
    {
      id: "openPreview",
      label: "Open the preview",
      hint: "Your app runs here while you change it. It comes with your first app.",
      href: latestProject && `${latestProject}?view=preview`,
    },
    {
      id: "connectGithub",
      label: "Connect GitHub",
      hint: "Optional. For private repositories, and to save your code there.",
      href: ACCOUNT_SETTINGS_URL,
    },
    {
      id: "addKeyOrSkill",
      label: "Add an AI key or a skill",
      hint: "Optional. Use your own model account, or save instructions the agent follows.",
      href: AI_PROVIDERS_SETTINGS_URL,
    },
    {
      id: "ship",
      label: "Publish or export to GitHub",
      hint: "When your app is ready to show or to keep.",
      href: latestProject,
    },
  ];

  const line = (
    <button
      onClick={() => setExpanded(true)}
      className="group flex h-9 w-fit items-center gap-2 rounded-lg text-sm text-muted-foreground transition-colors outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
    >
      Get started, {doneCount} of {steps.length} done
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

      <ol
        className={firstVisit
          ? "mt-3 -mx-3 grid gap-x-2 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5"
          : cn("mt-3 -ml-3 flex flex-wrap gap-x-2 max-sm:flex-col", projects.length === 1 && "lg:flex-col")}
      >
        {steps.map((step) => {
          const done = progress[step.id];
          const content = (
            <>
              <Glyph name={done ? "done" : "open"} size={15} className={cn("shrink-0", done ? "text-success" : "text-muted-foreground")} />
              <span className={done ? "text-muted-foreground" : "text-foreground"}>{step.label}</span>
              {!done && (step.href || step.id === "createProject") && (
                <ChevronRightIcon
                  aria-hidden
                  className="size-3.5 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5"
                />
              )}
            </>
          );
          const className = "group flex h-11 w-full items-center gap-2.5 rounded-lg px-3 text-left text-sm font-medium transition-colors";
          const problem = step.id === "connectGithub" ? github.problem : undefined;
          const hint = done ? undefined : (problem ?? (firstVisit ? step.hint : undefined));
          const hintId = hint && `first-run-${step.id}`;

          return (
            <li key={step.id} data-done={done}>
              {done ? (
                <div className={className}>
                  {content}
                  <span className="sr-only">(done)</span>
                </div>
              ) : step.href ? (
                <Link href={step.href} aria-describedby={hintId} className={cn(className, "hover:bg-muted")}>
                  {content}
                </Link>
              ) : step.id === "createProject" ? (
                <button type="button" onClick={onCreate} aria-describedby={hintId} className={cn(className, "hover:bg-muted")}>
                  {content}
                </button>
              ) : (
                <div className={className}>{content}</div>
              )}
              {hint && <p id={hintId} className="max-w-80 px-3 pb-3 text-[13px] text-pretty text-muted-foreground">{hint}</p>}
            </li>
          );
        })}
      </ol>
    </section>
  );

  if (expanded) return list;
  // On a first visit and beside a lone project the steps stand open on wide screens; otherwise they are one line.
  if (projects.length > 1) return line;
  return (
    <>
      <div className="lg:hidden">{line}</div>
      <div className="max-lg:hidden">{list}</div>
    </>
  );
};
