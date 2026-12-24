"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Allotment } from "allotment";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useTheme } from "next-themes";
import { useRouter, useSearchParams } from "next/navigation";
import {
  ChevronDownIcon,
  CircleHelpIcon,
  ClockArrowUpIcon,
  CloudCheckIcon,
  CodeIcon,
  DownloadIcon,
  EyeIcon,
  HistoryIcon,
  LayoutGridIcon,
  LoaderIcon,
  MessageSquareIcon,
  MessageSquareWarningIcon,
  MoreHorizontalIcon,
  MoonIcon,
  PanelLeftOpenIcon,
  GraduationCapIcon,
  PlugIcon,
  PlusIcon,
  RocketIcon,
  SettingsIcon,
  Share2Icon,
  SunIcon,
  UserIcon,
} from "lucide-react";
import { formatDistanceToNow } from "date-fns";
import { toast } from "sonner";

import { cn } from "@/lib/utils";
import { useCommandPalette, useProjectCommands } from "@/lib/command-palette";
import { CodenayaLogo } from "@/components/codenaya-logo";
import { HelpMenu } from "@/components/help-menu";
import { UserMenu } from "@/components/user-menu";
import { NeedsYouSlot } from "@/features/integrations/components/needs-you-slot";
import { useIsCompact, useIsMobile } from "@/hooks/use-mobile";
import { ConversationSidebar } from "@/features/conversations/components/conversation-sidebar";
import { ProjectSwarmBoard } from "@/features/conversations/components/project-swarm-board";
import { useEditorLeaveGuard } from "@/features/editor/hooks/use-editor-leave-guard";
import { useEditorStore } from "@/features/editor/store/use-editor-store";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";

import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { ACCOUNT_SETTINGS_URL } from "@/features/settings/nav";

import { FileExplorer } from "./file-explorer";
import { UploadConflictDialog, UploadProgressPanel } from "./file-explorer/upload-panel";
import { SourceControlPane } from "./source-control-pane";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Id } from "../../../../convex/_generated/dataModel";
import { ExportPopover } from "./export-popover";
import { PreviewView } from "./preview-view";
import { SharePopover } from "@/features/share/components/share-popover";
import { ImportNotice } from "./import-notice";
import { EnvVarsDialog } from "./env-vars-dialog";
import { useDownloadZip } from "../hooks/use-download-zip";
import { useChatPanelStore } from "../store/use-chat-panel-store";
import { SecurityScanDialog } from "@/features/security/components/security-scan-dialog";
import { useProject } from "../hooks/use-projects";
import { useFiles } from "../hooks/use-files";
import { useFileUpload } from "../hooks/use-file-upload";
import { useRunState } from "@/features/conversations/hooks/use-conversations";
import { useBuildSignals } from "@/hooks/use-build-signals";
import { hasRootPackageJson } from "@/features/sandbox-preview/utils/file-tree";
import { useProjectRename } from "../hooks/use-project-rename";
import { DeleteProjectDialog, ProjectActionsMenu } from "./project-actions";
import { PublishDialog } from "@/features/showcase/components/publish-dialog";
import { PublishedMenu } from "@/features/showcase/components/published-menu";
import { useIsProjectPublished } from "@/features/showcase/hooks/use-showcase";
import { useProjectIntegrations } from "@/features/integrations/components/project-integrations-context";
import { ProjectSkillsDialog } from "@/features/skills/components/project-skills-panel";
import { ReportProblemDialog } from "@/features/feedback/components/report-problem-dialog";
import {
  type IdeView,
  loadIdeSession,
  restorableTabs,
  saveIdeSession,
} from "../utils/ide-session";
import { activeViewFor, buildMayOpenPreview, visibleViews } from "../utils/workspace-mode";
import { useWorkspaceMode } from "@/features/settings/hooks/use-workspace-mode";

const EditorView = dynamic(
  () => import("@/features/editor/components/editor-view").then((mod) => mod.EditorView),
  { ssr: false },
);

const MIN_SIDEBAR_WIDTH = 200;
const MAX_SIDEBAR_WIDTH = 800;
const DEFAULT_SIDEBAR_WIDTH = 350;
const DEFAULT_MAIN_SIZE = 1000;

const noopSubscribe = () => () => {};

const VIEW_TABS = [
  { view: "chat", label: "Chat", icon: MessageSquareIcon },
  { view: "board", label: "Board", icon: LayoutGridIcon },
  { view: "editor", label: "Code", icon: CodeIcon },
  { view: "preview", label: "Preview", icon: EyeIcon },
] as const;

const Tab = ({
  label,
  isActive,
  onClick,
}: {
  label: string;
  isActive: boolean;
  onClick: () => void;
}) => {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={isActive}
      onClick={onClick}
      className={cn(
        "flex items-center justify-center px-3 py-1 cursor-pointer transition-all duration-200 select-none",
        "rounded-md text-xs font-medium",
        isActive
          ? "bg-background text-foreground shadow-sm ring-1 ring-border/60"
          : "text-muted-foreground hover:text-foreground hover:bg-muted/30"
      )}
    >
      {label}
    </button>
  );
};

export const ProjectIdView = ({
  projectId,
}: {
  projectId: Id<"projects">;
}) => {
  const isMobile = useIsMobile();
  useEditorLeaveGuard(projectId);
  const uploads = useFileUpload(projectId);
  // Below desktop width the chat is a tab rather than a side panel.
  const isCompact = useIsCompact();
  // Switching preview engines reloads the page with `?view=preview` so the user
  // lands back on the preview they were using.
  const openOnPreview = useSearchParams().get("view") === "preview";
  // Otherwise the view the user left the project on (#315), read in the browser
  // only so the server renders the default; else phones and tablets open on
  // the chat, and desktops, which show the chat as a side panel (see
  // ProjectIdLayout), fall back to the editor.
  const savedView = useSyncExternalStore(
    noopSubscribe,
    () => loadIdeSession(projectId)?.view ?? null,
    () => null,
  );
  const [pickedView, setSelectedView] = useState<IdeView | null>(openOnPreview ? "preview" : null);
  // Chat-first and the agent board hide the code (#524, #525); "Open code for
  // this session" shows the IDE for this visit without changing the setting.
  const { mode: accountMode } = useWorkspaceMode();
  const [codeOpened, setCodeOpened] = useState(false);
  const mode = codeOpened ? "ide" : accountMode;
  // Board mode opens on the board, phones and tablets included.
  const selectedView: IdeView = pickedView ?? savedView ?? (mode === "board" ? "board" : "chat");
  const viewTabs = VIEW_TABS.filter(({ view }) => visibleViews(mode, isCompact).includes(view));
  const activeView = activeViewFor(selectedView, mode, isCompact);
  // The preview boots a cloud sandbox or WebContainer as soon as it mounts, so
  // mount it on first open and keep it mounted so tab switches don't reboot it.
  // It only opens by itself when the user left the project on it.
  const [previewOpened, setPreviewOpened] = useState(openOnPreview);
  if (activeView === "preview" && !previewOpened) setPreviewOpened(true);

  // A run is writing the first build when the project was seeded and no run
  // has written files yet, or when it starts before package.json exists.
  // Seeded projects have package.json from creation, so it can't tell (#338).
  // Desktops open on the preview, which shows the build and then the app as
  // soon as its sandbox runs (#337). Elsewhere the preview mounts (hidden) once
  // package.json lands so the sandbox boots during the run, and the IDE
  // switches to it when the run ends, unless the user picked a tab meanwhile.
  // Phones keep the chat and get a toast (#254). Board mode keeps the board:
  // the preview still mounts, but never takes the active view (#525).
  const buildOpensPreview = buildMayOpenPreview(mode);
  const runState = useRunState(projectId);
  // undefined while loading, null when no run is going.
  const activeRun = runState && (runState.isRunning ? runState : null);
  const project = useProject(projectId);
  const files = useFiles(projectId);
  const hasPackageJson = files ? hasRootPackageJson(files) : false;

  // Reopen the saved tabs once the file list is in, minus deleted files, then
  // keep the session saved as the user moves around (#315).
  const restoreTabs = useEditorStore((state) => state.restoreTabs);
  const { openTabs, activeTabId } = useEditorStore((state) => state.getTabState(projectId));
  const tabsRestored = useRef(false);
  useEffect(() => {
    if (tabsRestored.current || !files) return;
    tabsRestored.current = true;
    const session = loadIdeSession(projectId);
    if (!session) return;
    const tabs = restorableTabs(session, new Set(files.map((file) => file._id)));
    restoreTabs(projectId, tabs.openTabs as Id<"files">[], tabs.activeTabId as Id<"files"> | null);
  }, [files, projectId, restoreTabs]);
  // Chat-first keeps the picked view rather than its Preview fallback, so a
  // saved Code view reopens after switching back to the IDE.
  const sessionView = mode !== "ide" ? selectedView : activeView;
  useEffect(() => {
    // Not before the restore, or the empty starting tabs would overwrite the saved ones.
    if (!tabsRestored.current) return;
    saveIdeSession(projectId, { view: sessionView, openTabs, activeTabId });
  }, [projectId, sessionView, openTabs, activeTabId]);
  const [firstBuild, setFirstBuild] = useState(false);
  const [viewPickedDuringBuild, setViewPickedDuringBuild] = useState(false);
  const [previewReadyToasts, setPreviewReadyToasts] = useState(0);
  if (!firstBuild && activeRun && (activeRun.firstBuild || (files && !hasPackageJson))) {
    setFirstBuild(true);
    setViewPickedDuringBuild(false);
    // Only in place of the empty editor: a project without a root package.json
    // reads as a first build on every run, and a picked tab must stay. A view
    // restored from the last visit (#315) is not a pick, so the build wins.
    if (buildOpensPreview && !isCompact && (pickedView ?? "chat") === "chat") {
      setSelectedView("preview");
      setPreviewOpened(true);
    }
  }
  if (firstBuild && hasPackageJson && !previewOpened) setPreviewOpened(true);
  if (firstBuild && activeRun === null) {
    setFirstBuild(false);
    if (hasPackageJson && !viewPickedDuringBuild) {
      // A seeded project whose build did not verify keeps its first build
      // pending: its preview is not ready.
      if (isMobile) {
        if (project?.firstBuildPending !== true) setPreviewReadyToasts((count) => count + 1);
      } else if (buildOpensPreview) {
        setSelectedView("preview");
      }
    }
  }

  useEffect(() => {
    if (previewReadyToasts === 0) return;
    toast.success("Preview ready", {
      // Clear of the phone tab bar at the bottom.
      position: "top-center",
      action: {
        label: "Open",
        onClick: () => {
          setSelectedView("preview");
        },
      },
    });
  }, [previewReadyToasts]);

  const selectView = (view: IdeView) => {
    setSelectedView(view);
    if (firstBuild) setViewPickedDuringBuild(true);
  };
  const onElementPicked = useCallback(() => {
    if (!isCompact) return;
    setSelectedView("chat");
    if (firstBuild) setViewPickedDuringBuild(true);
  }, [isCompact, firstBuild]);
  const [explorerView, setExplorerView] = useState("files");
  const [publishDialogOpen, setPublishDialogOpen] = useState(false);
  const [skillsDialogOpen, setSkillsDialogOpen] = useState(false);
  const [actionsOpen, setActionsOpen] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const actionsTrigger = useRef<HTMLButtonElement>(null);
  const pendingAction = useRef<(() => void) | null>(null);
  const commands = useCommandPalette((state) => state.commands);
  const closeForAction = (action: () => void) => {
    pendingAction.current = action;
    setActionsOpen(false);
  };
  const { openIntegrations } = useProjectIntegrations();
  const showcaseId = useIsProjectPublished(projectId);
  const rename = useProjectRename(project);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [envVarsOpen, setEnvVarsOpen] = useState(false);
  const zipExport = useDownloadZip(projectId);
  const { isHidden: isChatHidden, setHidden: setChatHidden } = useChatPanelStore();
  const router = useRouter();
  const { resolvedTheme, setTheme } = useTheme();
  const themeToggle = (
    <Button
      variant="ghost"
      size="icon-sm"
      onClick={() => setTheme(resolvedTheme === "dark" ? "light" : "dark")}
      aria-label="Toggle theme"
      title="Toggle theme"
    >
      <MoonIcon aria-hidden="true" className="dark:hidden" />
      <SunIcon aria-hidden="true" className="hidden dark:block" />
    </Button>
  );

  const openCode = () => {
    setCodeOpened(true);
    selectView("editor");
  };

  useProjectCommands({
    "show-code": mode === "ide" ? () => selectView("editor") : null,
    "open-code-session": mode !== "ide" ? openCode : null,
    // Chat mode opens the code session first; the explorer lives there.
    "source-control": () => { openCode(); setExplorerView("source-control"); },
    "show-preview": () => selectView("preview"),
    // Desktops toggle the side panel (ProjectIdLayout); here the chat is a tab.
    "toggle-chat": isCompact
      ? () => selectView(activeView === "chat" ? activeViewFor("editor", mode, true) : "chat")
      : null,
    publish: showcaseId === null ? () => setPublishDialogOpen(true) : null,
    "download-zip": () => void zipExport.download(),
    integrations: openIntegrations,
    skills: () => setSkillsDialogOpen(true),
    "env-vars": () => setEnvVarsOpen(true),
  });

  useBuildSignals({
    projectName: project?.name,
    activeRun,
    onOpenPreview: () => selectView("preview"),
  });

  return (
    <>
      <PublishDialog
        open={publishDialogOpen}
        onOpenChange={setPublishDialogOpen}
        projectId={projectId}
        projectName={project?.name ?? ""}
      />
      <ProjectSkillsDialog
        projectId={projectId}
        open={skillsDialogOpen}
        onOpenChange={setSkillsDialogOpen}
      />
      <EnvVarsDialog
        projectId={projectId}
        open={envVarsOpen}
        onOpenChange={setEnvVarsOpen}
      />
      {uploads.conflict && (
        <UploadConflictDialog
          name={uploads.conflict.name}
          canUndo={uploads.conflict.canUndo}
          onChoose={uploads.answerConflict}
        />
      )}
      {/* Opened from the phone menu; desktops have it in the user menu. */}
      <ReportProblemDialog
        open={reportOpen}
        onOpenChange={setReportOpen}
        returnFocus={() => actionsTrigger.current?.focus()}
      />
      {/* The palette's Export ZIP; the Export popover's button has its own. */}
      <SecurityScanDialog pending={zipExport.gate.pending} onDismiss={zipExport.gate.dismiss} />
      {project && (
        <DeleteProjectDialog
          project={project}
          open={deleteOpen}
          onOpenChange={setDeleteOpen}
          onDeleting={() => router.replace("/")}
        />
      )}
    <div className="@container/ide h-full flex flex-col gap-2">
      {project && <ImportNotice project={project} onAddVariables={() => setEnvVarsOpen(true)} />}
      {/* ─── Unified Navbar ─── */}
      <nav className="shrink-0 h-11 flex items-center gap-1.5 px-2 @3xl:gap-3 @3xl:px-3 rounded-xl bg-card border border-border/60 shadow-card">
        {/* Left: Brand + Project Name + Save */}
        <div className="flex items-center gap-1.5 @3xl:gap-2.5 min-w-0 flex-1 max-w-[60%] @3xl:max-w-none">
          {/* Brings back the desktop chat panel after "Toggle chat panel". */}
          {!isCompact && isChatHidden && (
            <button
              onClick={() => setChatHidden(false)}
              aria-label="Show chat panel"
              title="Show chat panel"
              className="grid size-7 shrink-0 place-items-center rounded-md text-muted-foreground hover:text-foreground hover:bg-muted/50 transition-colors"
            >
              <PanelLeftOpenIcon aria-hidden="true" className="size-4" />
            </button>
          )}
          {/* Brand */}
          <Link href="/" className="flex items-center gap-2 shrink-0 group">
            <CodenayaLogo
              size={18}
              className="transition-transform duration-200 group-hover:rotate-12"
            />
            {/* Gives its room to the "Needs you" entry: the row has none to spare. */}
            <span className="text-xs font-semibold tracking-tight text-foreground hidden @2xl:inline [nav:has([data-needs-you])_&]:@max-6xl:hidden">
              codenaya
            </span>
          </Link>

          {/* Separator */}
          <div className="hidden @3xl:block w-px h-4 bg-border/50 shrink-0" />

          {/* Project Name */}
          {rename.isRenaming ? (
            <input
              {...rename.inputProps}
              type="text"
              className="min-w-0 @3xl:min-w-32 flex-1 @3xl:flex-none text-xs bg-transparent text-foreground outline-none focus:ring-1 focus:ring-brand/40 aria-invalid:ring-destructive focus:ring-inset rounded px-1 py-0.5 font-medium max-w-none @3xl:max-w-44 truncate"
            />
          ) : (
            <button
              onClick={rename.start}
              className="min-w-0 text-xs font-medium text-foreground/80 hover:text-foreground truncate max-w-none @3xl:max-w-44 transition-colors"
            >
              {project?.name ?? "Loading..."}
            </button>
          )}
          {project && (
            <ProjectActionsMenu
              project={project}
              align="start"
              onRename={rename.start}
              onDelete={() => setDeleteOpen(true)}
              trigger={
                <button
                  aria-label="Project actions"
                  title="Project actions"
                  className="-ml-1.5 hidden @3xl:grid size-5 shrink-0 place-items-center rounded-md text-muted-foreground hover:text-foreground hover:bg-muted/50 transition-colors"
                >
                  <ChevronDownIcon className="size-3.5" />
                </button>
              }
            />
          )}

          {/* Save status */}
          {project?.importStatus === "importing" ? (
            <Tooltip>
              <TooltipTrigger asChild>
                <LoaderIcon className="hidden @3xl:block size-3 text-muted-foreground animate-spin shrink-0" />
              </TooltipTrigger>
              <TooltipContent>Importing...</TooltipContent>
            </Tooltip>
          ) : (
            // Hidden on phones so the project name keeps its room.
            <Tooltip>
              <TooltipTrigger asChild>
                <CloudCheckIcon className="hidden @md:block size-3 text-muted-foreground/60 shrink-0" />
              </TooltipTrigger>
              <TooltipContent>
                Saved{" "}
                {project?.updatedAt
                  ? formatDistanceToNow(project.updatedAt, { addSuffix: true })
                  : ""}
              </TooltipContent>
            </Tooltip>
          )}
        </div>

        {/* Center: view tabs (phones use the bottom tab bar; desktops keep
            the chat beside them, so they only switch Code / Preview) */}
        {!isMobile && viewTabs.length > 1 && (
          <div
            role="tablist"
            aria-label="Workspace views"
            className="flex items-center p-0.5 bg-muted/40 rounded-lg border border-border/40"
          >
            {viewTabs.map(({ view, label }) => (
              <Tab
                key={view}
                label={label}
                isActive={activeView === view}
                onClick={() => selectView(view)}
              />
            ))}
          </div>
        )}

        {/* Desktop actions keep their existing layout. */}
        <div className="hidden @3xl:flex items-center gap-1.5 shrink-0">
          {mode !== "ide" && (
            <button
              onClick={openCode}
              aria-label="Open code for this session"
              title="Open code for this session"
              className="flex items-center gap-1.5 h-8 px-2 @3xl:px-3 text-xs font-medium text-muted-foreground hover:text-foreground hover:bg-muted/50 rounded-lg transition-colors"
            >
              <CodeIcon aria-hidden="true" className="size-3.5" />
              <span className="hidden @3xl:inline">Open code</span>
            </button>
          )}
          {showcaseId && (
            <PublishedMenu
              showcaseId={showcaseId}
              className="flex items-center gap-1.5 h-8 px-2 @3xl:px-3 text-xs font-medium text-muted-foreground hover:text-foreground hover:bg-muted/50 rounded-lg transition-colors"
            />
          )}
          {showcaseId === null && (
            <button
              onClick={() => setPublishDialogOpen(true)}
              aria-label="Publish"
              title="Publish"
              className="flex items-center gap-1.5 h-8 px-2 @3xl:px-3 text-xs font-medium text-muted-foreground hover:text-foreground hover:bg-muted/50 rounded-lg transition-colors"
            >
              <RocketIcon aria-hidden="true" className="size-3.5" />
              <span className="hidden @3xl:inline">Publish</span>
            </button>
          )}
          <button
            onClick={() => openIntegrations()}
            aria-label="Integrations"
            title="Integrations"
            className="flex items-center gap-1.5 h-8 px-2 @3xl:px-3 text-xs font-medium text-muted-foreground hover:text-foreground hover:bg-muted/50 rounded-lg transition-colors"
          >
            <PlugIcon aria-hidden="true" className="size-3.5" />
            <span className="hidden @3xl:inline [nav:has([data-needs-you])_&]:@max-[53rem]/ide:hidden">Integrations</span>
          </button>
          <button
            onClick={() => setSkillsDialogOpen(true)}
            aria-label="Skills"
            title="Skills"
            className="flex items-center gap-1.5 h-8 px-2 @3xl:px-3 text-xs font-medium text-muted-foreground hover:text-foreground hover:bg-muted/50 rounded-lg transition-colors"
          >
            <GraduationCapIcon aria-hidden="true" className="size-3.5" />
            <span className="hidden @3xl:inline [nav:has([data-needs-you])_&]:@max-[53rem]/ide:hidden">Skills</span>
          </button>
          <ExportPopover projectId={projectId} fallbackAnchorRef={actionsTrigger} />
          <SharePopover projectId={projectId} />
          <NeedsYouSlot bar="project" />
          {themeToggle}
          <HelpMenu className="size-8" />
          <div className="w-px h-4 bg-border/40" />
          <UserMenu avatarClassName="size-6" />
        </div>
        <div className={cn("ml-auto flex items-center gap-1.5 shrink-0 @3xl:hidden", rename.isRenaming && "hidden")}>
          {showcaseId === null && (
            <Button size="sm" className="rounded-full" onClick={() => setPublishDialogOpen(true)}>
              Publish
            </Button>
          )}
          <NeedsYouSlot bar="project" />
          {themeToggle}
          <Sheet open={actionsOpen} onOpenChange={setActionsOpen}>
            <SheetTrigger asChild>
              <Button ref={actionsTrigger} variant="ghost" size="icon-sm" aria-label="More actions">
                <MoreHorizontalIcon aria-hidden="true" />
              </Button>
            </SheetTrigger>
            <SheetContent
              side="bottom"
              className="max-h-[85dvh] overflow-y-auto gap-0 rounded-t-xl pb-[max(1rem,env(safe-area-inset-bottom))]"
              onCloseAutoFocus={(event) => {
                const action = pendingAction.current;
                if (!action) return;
                // Return focus before the next dialog takes it (#317).
                event.preventDefault();
                pendingAction.current = null;
                actionsTrigger.current?.focus();
                action();
              }}
            >
              <SheetHeader>
                <SheetTitle>Project menu</SheetTitle>
                <SheetDescription className="break-words">{project?.name}</SheetDescription>
              </SheetHeader>
              <div className="flex flex-col gap-1 px-4">
                <Button variant="ghost" className="h-11 justify-start" onClick={() => closeForAction(openIntegrations)}>
                  <PlugIcon aria-hidden="true" /> Integrations
                </Button>
                <Button variant="ghost" className="h-11 justify-start" onClick={() => closeForAction(() => setSkillsDialogOpen(true))}>
                  <GraduationCapIcon aria-hidden="true" /> Skills
                </Button>
                <ExportPopover projectId={projectId} registerCommands={false} trigger={
                  <Button variant="ghost" className="h-11 justify-start"><DownloadIcon aria-hidden="true" /> Export</Button>
                } />
                {([
                  ["version-history", "Version history", ClockArrowUpIcon],
                  ["past-conversations", "Past conversations", HistoryIcon],
                  ["new-conversation", "New conversation", PlusIcon],
                ] as const).map(([id, label, Icon]) => (
                  <Button key={id} variant="ghost" className="h-11 justify-start" disabled={!commands[id]} onClick={() => closeForAction(() => commands[id]?.())}>
                    <Icon aria-hidden="true" /> {label}
                  </Button>
                ))}
                <HelpMenu trigger={<Button variant="ghost" className="h-11 justify-start"><CircleHelpIcon aria-hidden="true" /> Help</Button>} />
                <Button variant="ghost" className="h-11 justify-start" asChild>
                  <Link href={ACCOUNT_SETTINGS_URL}><UserIcon aria-hidden="true" /> Account</Link>
                </Button>
                <Button variant="ghost" className="h-11 justify-start" onClick={() => closeForAction(() => setReportOpen(true))}>
                  <MessageSquareWarningIcon aria-hidden="true" /> Report a problem
                </Button>
                <SharePopover projectId={projectId} trigger={<Button variant="ghost" className="h-11 justify-start"><Share2Icon aria-hidden="true" /> Share</Button>} />
                {showcaseId && (
                  <PublishedMenu showcaseId={showcaseId} trigger={<Button variant="ghost" className="h-11 justify-start"><RocketIcon aria-hidden="true" /> Showcase</Button>} />
                )}
                {project && (
                  <ProjectActionsMenu project={project}
                    onRename={() => closeForAction(rename.start)}
                    onDelete={() => closeForAction(() => setDeleteOpen(true))}
                    trigger={<Button variant="ghost" className="h-11 justify-start"><SettingsIcon aria-hidden="true" /> Project actions</Button>}
                  />
                )}
                {mode !== "ide" && (
                  <Button variant="ghost" className="h-11 justify-start" onClick={() => closeForAction(openCode)}>
                    <CodeIcon aria-hidden="true" /> Open code for this session
                  </Button>
                )}
              </div>
            </SheetContent>
          </Sheet>
        </div>
      </nav>

      {/* ─── Content ─── */}
      <div className="flex-1 relative min-h-0">
        {isCompact && (
          <div
            className={cn(
              "absolute inset-0 flex flex-col",
              activeView !== "chat" && "invisible"
            )}
          >
            <div className="h-full rounded-xl bg-card border border-border/60 shadow-card flex flex-col overflow-hidden relative">
              <ConversationSidebar projectId={projectId} actionsInSheet />
            </div>
          </div>
        )}
        {mode === "ide" && (
        <div
          className={cn(
            "absolute inset-0 flex gap-2 transition-none",
            activeView !== "editor" && "invisible"
          )}
        >
          {/* Phones stack the explorer above the editor. */}
          <Allotment
            key={isMobile ? "stacked" : "side-by-side"}
            vertical={isMobile}
            defaultSizes={[DEFAULT_SIDEBAR_WIDTH, DEFAULT_MAIN_SIZE]}
          >
            <Allotment.Pane
              snap
              minSize={MIN_SIDEBAR_WIDTH}
              maxSize={MAX_SIDEBAR_WIDTH}
              preferredSize={DEFAULT_SIDEBAR_WIDTH}
            >
              <div className={cn("h-full box-border", isMobile ? "pb-1" : "pr-1")}>
                <div className="h-full rounded-xl bg-card border border-border/60 shadow-card overflow-hidden flex flex-col">
                  <Tabs value={explorerView} onValueChange={setExplorerView} className="min-h-0 flex-1 gap-0">
                    <TabsList aria-label="Explorer views" className="m-1 h-8 w-auto shrink-0">
                      <TabsTrigger value="files" className="text-xs">Files</TabsTrigger>
                      <TabsTrigger value="source-control" className="text-xs">Source control</TabsTrigger>
                    </TabsList>
                    <TabsContent value="files" className="flex min-h-0 flex-col border-t">
                      <FileExplorer projectId={projectId} upload={uploads.upload} />
                    </TabsContent>
                    <TabsContent value="source-control" className="flex min-h-0 flex-col border-t">
                      {activeView === "editor" && <SourceControlPane projectId={projectId} project={project} disabled={activeRun !== null} />}
                    </TabsContent>
                  </Tabs>
                  {uploads.rows && (
                    <UploadProgressPanel
                      rows={uploads.rows}
                      onCancel={uploads.cancel}
                      onDismiss={() => uploads.setRows(null)}
                    />
                  )}
                </div>
              </div>
            </Allotment.Pane>
            <Allotment.Pane>
              <div className={cn("h-full box-border", isMobile ? "pt-1" : "pl-1")}>
                <div className="h-full rounded-xl bg-card border border-border/60 shadow-card overflow-hidden flex flex-col relative">
                  <EditorView projectId={projectId} />
                </div>
              </div>
            </Allotment.Pane>
          </Allotment>
        </div>
        )}
        {mode === "board" && (
          <div
            className={cn(
              "absolute inset-0 flex flex-col",
              activeView !== "board" && "invisible"
            )}
          >
            <ProjectSwarmBoard projectId={projectId} />
          </div>
        )}
        <div
          className={cn(
            "absolute inset-0 flex flex-col",
            activeView !== "preview" && "invisible"
          )}
        >
          {previewOpened && (
            <PreviewView
              projectId={projectId}
              firstBuild={firstBuild}
              visible={activeView === "preview"}
              onElementPicked={onElementPicked}
              onOpenEnvVars={() => setEnvVarsOpen(true)}
            />
          )}
        </div>
      </div>

      {/* ─── Phone tab bar ─── */}
      {isMobile && (
        <div
          role="tablist"
          aria-label="Workspace views"
          className={cn(
            "shrink-0 grid gap-1 p-1 mb-[env(safe-area-inset-bottom)] rounded-xl bg-card border border-border/60 shadow-card",
            viewTabs.length === 2 ? "grid-cols-2" : "grid-cols-3"
          )}
        >
          {viewTabs.map(({ view, label, icon: Icon }) => (
            <button
              key={view}
              type="button"
              role="tab"
              aria-selected={activeView === view}
              onClick={() => selectView(view)}
              className={cn(
                "flex h-11 flex-col items-center justify-center gap-0.5 rounded-lg text-[11px] font-medium transition-colors select-none",
                activeView === view
                  ? "bg-muted text-foreground"
                  : "text-muted-foreground hover:text-foreground"
              )}
            >
              <Icon aria-hidden="true" className="size-4" />
              {label}
            </button>
          ))}
        </div>
      )}
    </div>
    </>
  );
};
