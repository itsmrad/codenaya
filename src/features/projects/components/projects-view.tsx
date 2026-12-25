"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { toast } from "sonner";
import { GitBranch, Search } from "lucide-react";

import { DASHBOARD_COLUMN } from "@/components/app-navbar";
import { cn } from "@/lib/utils";
import { useCommandPalette } from "@/lib/command-palette";
import { useIsMac } from "@/lib/hooks/use-is-mac";
import { Spinner } from "@/components/ui/spinner";
import { Kbd } from "@/components/ui/kbd";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { CommunityRail } from "@/features/showcase/components/community-rail";
import { StarterTemplates } from "@/features/templates/components/starter-templates";
import { takePendingTemplate } from "@/features/templates/utils/pending-template";

import { useArchivedProjects, useProjects } from "../hooks/use-projects";
import { useDashboardTab } from "../hooks/use-dashboard-tab";
import { useLinkedPrompt } from "../hooks/use-linked-prompt";
import { useStartPictures } from "../hooks/use-start-pictures";
import { useCreateProjectFromPrompt } from "../hooks/use-create-project-from-prompt";
import { clearPendingPrompt, peekPendingPrompt, peekPendingPromptDraft, resumePendingPrompt, savePendingPrompt } from "../utils/pending-prompt";
import {
  PENDING_RETRY_TOAST_ID, getProjectGeneration, getProjectHandoff, isCurrentProjectGeneration, getServerProjectGeneration, getServerProjectHandoff,
  runProjectHandoff, subscribeProjectHandoff,
} from "../utils/project-handoff";
import { takePendingImport } from "../utils/pending-import";
import { githubRepoUrl, parseGithubRepo } from "../utils/github-repo";
import { FirstRunChecklist } from "./first-run-checklist";
import { ImportGithubDialog } from "./import-github-dialog";
import { NewProjectDialog } from "./new-project-dialog";
import { PromptComposer } from "./prompt-composer";
import { ProjectsGrid } from "./projects-grid";
import { RecentChats } from "./recent-chats";

const LINK =
  "flex h-9 w-fit items-center gap-2 rounded-lg text-sm text-muted-foreground transition-colors outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring";

/** A tab as a heading: the chosen one is in ink. */
const TAB =
  "h-full flex-none rounded-lg border-0 px-0 text-base font-semibold tracking-[-0.02em] max-[359px]:text-sm sm:text-xl data-[state=active]:bg-transparent data-[state=active]:shadow-none dark:data-[state=active]:bg-transparent";

interface ProjectsViewProps {
  /** A validated `owner/repo` from an "Open in Codenaya" link (`/?import=`). */
  linkedRepo?: string | null;
}

export const ProjectsView = ({ linkedRepo = null }: ProjectsViewProps) => {
  const openCommandPalette = useCommandPalette((state) => state.setOpen);
  const [importDialogOpen, setImportDialogOpen] = useState(linkedRepo !== null);
  const [importRepo, setImportRepo] = useState(linkedRepo);
  const [newProjectDialogOpen, setNewProjectDialogOpen] = useState(false);
  const isMac = useIsMac();

  const allProjects = useProjects();
  const { createProject, isSubmitting } = useCreateProjectFromPrompt();
  const pictures = useStartPictures();
  const [tab, setTab] = useDashboardTab();
  const [linkedPrompt, dropLinkedPrompt] = useLinkedPrompt(true);
  // The archived list is only needed on that tab, or to tell a first visit from "everything is archived".
  const archivedProjects = useArchivedProjects(tab === "archived" || allProjects?.length === 0);

  // Start behind a neutral shell even on the server: storage is only readable after mount.
  const handoff = useSyncExternalStore(subscribeProjectHandoff, getProjectHandoff, getServerProjectHandoff);
  const generation = useSyncExternalStore(subscribeProjectHandoff, getProjectGeneration, getServerProjectGeneration);
  const didResume = useRef(false);
  const composerRef = useRef<HTMLDivElement>(null);
  const createProjectRef = useRef(createProject);
  useEffect(() => {
    createProjectRef.current = createProject;
    if (didResume.current) return;
    didResume.current = true;
    // An attempt in flight, or a failed one already recovered into the composer, is never auto-retried.
    const { phase, draft: recovered } = getProjectHandoff();
    if (phase === "creating" || (phase === "idle" && recovered)) return;
    const pendingTemplate = takePendingTemplate();
    if (pendingTemplate) {
      // The template wins; a stale landing draft must not create a second project later.
      clearPendingPrompt();
      void runProjectHandoff(
        { prompt: pendingTemplate.prompt, templateId: pendingTemplate.id, framework: pendingTemplate.framework },
        () => createProjectRef.current(pendingTemplate.prompt, pendingTemplate.id, true, undefined, pendingTemplate.framework),
      );
      return;
    }
    const resume = async () => {
      const draft = peekPendingPromptDraft();
      if (!draft) return;
      const started = getProjectGeneration();
      const created = await runProjectHandoff(draft, async () =>
        await resumePendingPrompt((pending) =>
          createProjectRef.current(pending.prompt, undefined, true, pending.mode, pending.framework, pending.designKit),
        ) === true,
        peekPendingPromptDraft,
      );
      // A refusal that drops the draft (credentials) leaves nothing to retry.
      if (!created && isCurrentProjectGeneration(started) && peekPendingPrompt() !== null) {
        toast.error("Your prompt is saved. Try creating the project again.", {
          id: PENDING_RETRY_TOAST_ID,
          duration: Infinity,
          action: { label: "Retry", onClick: () => void resume() },
        });
      }
    };
    void resume();
  }, [createProject, generation]);
  // Activity hides the dashboard without unmounting it: effects re-run on reshow, refs survive.
  useEffect(() => () => { didResume.current = false; }, [generation]);

  // A repo from an "Open in Codenaya" link kept across sign-up, when the
  // visitor didn't come back through /import. Always taken, so it can't
  // resurface later. The user still confirms; nothing is imported here.
  useEffect(() => {
    const pending = takePendingImport();
    const repo = parseGithubRepo(pending ?? "");
    if (linkedRepo || (!repo && pending !== "")) return;
    // Take-once localStorage state can only be read after mount; a lazy
    // initialiser would run twice in Strict Mode.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setImportRepo(repo);
    setImportDialogOpen(true);
  }, [linkedRepo]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // Cmd/Ctrl+K is the command palette's, handled app-wide.
      if (e.metaKey || e.ctrlKey) {
        if (e.key === "i") {
          e.preventDefault();
          setImportDialogOpen(true);
        }
        if (e.key === "j") {
          e.preventDefault();
          setNewProjectDialogOpen(true);
        }
      }
    };

    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, []);

  if (handoff.phase !== "idle") {
    return (
      <main className="flex flex-1 items-center justify-center bg-background px-6 py-20">
        <div role="status" className="w-full max-w-xl text-center">
          <Spinner aria-hidden className="mx-auto mb-6 size-6 text-brand" />
          <h1 className="text-2xl font-medium tracking-tight text-foreground">
            {handoff.draft?.prompt ? "Starting your build" : "Loading projects…"}
          </h1>
          {handoff.draft?.prompt && (
            <p className="mt-4 line-clamp-4 whitespace-pre-wrap break-words text-muted-foreground">
              {handoff.draft?.prompt}
            </p>
          )}
        </div>
      </main>
    );
  }

  const firstRun =
    allProjects?.length === 0 && archivedProjects !== undefined && archivedProjects.length === 0;
  const lone = allProjects?.length === 1;
  const composer = (
    <PromptComposer
      key={`${generation}:${linkedPrompt ?? ""}`}
      pictures={pictures}
      initialPrompt={handoff.draft?.prompt ?? linkedPrompt}
      initialMode={handoff.draft?.mode}
      initialFramework={handoff.draft?.framework}
      initialDesignKit={handoff.draft?.designKit}
      onSubmit={(prompt, mode, framework, designKit, planFirst) => {
        dropLinkedPrompt();
        // An unedited template prompt still creates from its template.
        const templateId = handoff.draft?.prompt === prompt ? handoff.draft?.templateId : undefined;
        const draft = { prompt, mode: mode === "build" ? undefined : mode, framework, designKit, templateId };
        const hadPending = peekPendingPrompt() !== null;
        return runProjectHandoff(draft, async () => {
          if (hadPending) {
            savePendingPrompt(prompt, draft.mode, framework, designKit);
            return await resumePendingPrompt((pending) =>
              createProject(pending.prompt, undefined, true, pending.mode, pending.framework, pending.designKit, planFirst),
            ) === true;
          }
          return createProject(prompt, templateId, false, mode, framework, designKit, planFirst);
        }, () => hadPending ? peekPendingPromptDraft() : draft);
      }}
      isSubmitting={isSubmitting}
    />
  );
  const importLink = (
    <button onClick={() => setImportDialogOpen(true)} className={LINK}>
      <GitBranch className="size-4" />
      Import from GitHub
      <Kbd className="max-lg:hidden">{isMac ? "⌘I" : "Ctrl+I"}</Kbd>
    </button>
  );
  // Not when every project is archived: their steps say nothing about a first visit.
  const checklist = allProjects && (firstRun || allProjects.length > 0) && (
    <FirstRunChecklist
      projects={allProjects}
      onCreate={() => composerRef.current?.querySelector("textarea")?.focus()}
    />
  );
  const templates = (
    <StarterTemplates
      title="Start from a template"
      hideTitle={!firstRun}
      description={`Finished apps${process.env.SHOW_EXPO_TEMPLATE === "true" ? ", and a phone app the agent builds" : ""}. Pick one, then ask for changes.`}
    />
  );

  return (
    <>
      <ImportGithubDialog
        // Remount on a new repo so the form takes it as its default value.
        key={importRepo}
        open={importDialogOpen}
        onOpenChange={(open) => {
          setImportDialogOpen(open);
          if (!open) setImportRepo(null);
        }}
        defaultUrl={importRepo ? githubRepoUrl(importRepo) : undefined}
      />
      <NewProjectDialog
        open={newProjectDialogOpen}
        onOpenChange={setNewProjectDialogOpen}
      />

      <main className={cn(DASHBOARD_COLUMN, "flex-1 pb-20")}>
        {/* One section for both layouts, so the composer keeps its text when the projects arrive. */}
        <section
          className={firstRun
            ? "relative isolate mt-2 mb-2.5 flex min-h-[480px] flex-col justify-between gap-10 overflow-hidden rounded-2xl p-2 sm:mt-4 sm:p-6 lg:min-h-[520px]"
            // On the columns of the pictures below: the question over the first, the box over the rest.
            : "grid gap-x-6 pt-5 pb-7 sm:pt-8 lg:grid-cols-3 lg:pt-10 lg:pb-12 xl:grid-cols-4"}
        >
          {/* The one place in the app with the land: a still piece of the landing page's drawing, dot for dot. */}
          {firstRun && (["day", "night"] as const).map((hour) => (
            <picture key={hour} className={cn("absolute inset-0 -z-10", hour === "day" ? "dark:hidden" : "hidden dark:block")}>
              {/* As in the hero, each width has the drawing whose sun and cypresses stand clear of the box. */}
              <source media="(width < 40rem)" srcSet={`/landing/v2/phone-${hour}.webp`} />
              <source media="(width < 64rem)" srcSet={`/landing/v2/t1024-${hour}.webp`} />
              {/* A plain img, lazy, so only the shown theme's drawing is fetched. */}
              <img
                src={`/landing/v2/d1440-${hour}.webp`}
                alt=""
                loading="lazy"
                className="size-full object-cover object-top min-[480px]:object-[0_14%] sm:object-none sm:object-[100%_24%] sm:[image-rendering:pixelated] lg:object-[100%_12%]"
              />
            </picture>
          ))}
          <h2
            // The line height last: a text size after it would drop it.
            className={cn(firstRun
              ? "px-3 pt-4 text-5xl sm:px-2 sm:pt-2 sm:text-6xl lg:text-7xl"
              : "mb-4 text-[1.75rem] sm:text-4xl lg:text-[3.25rem]", "leading-none font-semibold tracking-[-0.045em] [word-spacing:0.05em]")}
          >
            What will <span className={firstRun ? "block" : "lg:block"}>you build?</span>
          </h2>
          <div ref={composerRef} className={firstRun ? "max-w-3xl" : "lg:col-span-2 lg:row-span-2 xl:col-span-3"}>{composer}</div>
          {!firstRun && (
            <div className="mt-2 flex flex-wrap gap-x-6 lg:flex-col lg:self-end">
              {importLink}
              <button onClick={() => openCommandPalette(true)} className={LINK}>
                <Search className="size-4" />
                Find a project
                <Kbd className="max-lg:hidden">{isMac ? "⌘K" : "Ctrl+K"}</Kbd>
              </button>
            </div>
          )}
        </section>
        {firstRun ? (
          <div className="space-y-12">
            <div className="space-y-6">
              {importLink}
              {checklist}
            </div>
            {templates}
            <CommunityRail />
          </div>
        ) : (
          <>
            <Tabs value={tab} onValueChange={setTab} className="relative gap-5">
              <TabsList className="h-9 gap-5 bg-transparent p-0 pointer-coarse:h-11 max-sm:gap-3 max-[359px]:gap-2">
                <TabsTrigger value="projects" className={TAB}>Projects</TabsTrigger>
                <TabsTrigger value="templates" className={TAB}>Templates</TabsTrigger>
                <TabsTrigger value="community" className={TAB}>Community</TabsTrigger>
                <TabsTrigger value="archived" className={TAB}>Archived</TabsTrigger>
              </TabsList>
              <TabsContent value="projects">
                {/* Beside a lone project, where the row is empty (below it on narrow screens). */}
                <ProjectsGrid projects={allProjects} aside={lone && <div className="max-lg:col-span-full">{checklist}</div>} />
                <RecentChats />
              </TabsContent>
              <TabsContent value="templates">{templates}</TabsContent>
              <TabsContent value="community" className="group">
                <CommunityRail />
                <p className="text-muted-foreground group-has-[section]:hidden">Nothing has been shared yet.</p>
              </TabsContent>
              <TabsContent value="archived">
                {archivedProjects?.length === 0 ? (
                  <p className="text-muted-foreground">No archived projects.</p>
                ) : (
                  <ProjectsGrid projects={archivedProjects} />
                )}
              </TabsContent>
            </Tabs>

            {/* After the projects, so it never stands before the most recent one (#572). */}
            {!(lone && tab === "projects") && <div className="mt-10">{checklist}</div>}
          </>
        )}
      </main>
    </>
  );
};
