"use client";

import { type FocusEvent, useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import * as TabsPrimitive from "@radix-ui/react-tabs";
import { Allotment } from "allotment";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useTheme } from "next-themes";
import { useRouter, useSearchParams } from "next/navigation";
import {
  ChevronDownIcon,
  CircleHelpIcon,
  CloudCheckIcon,
  CodeIcon,
  HistoryIcon,
  ListXIcon,
  LoaderIcon,
  MessageSquareWarningIcon,
  MoreHorizontalIcon,
  MoonIcon,
  NetworkIcon,
  PanelLeftOpenIcon,
  PlusIcon,
  SearchIcon,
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
import { CoverLandscape } from "@/components/cover-landscape";
import { Glyph } from "@/components/glyph/glyph";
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
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Separator } from "@/components/ui/separator";
import { Tabs, TabsContent, underlineTabClassName } from "@/components/ui/tabs";
import { Id } from "../../../../convex/_generated/dataModel";
import { ExportPopover } from "./export-popover";
import { Panes } from "./panes";
import { PreviewView } from "./preview-view";
import { SharePopover } from "@/features/share/components/share-popover";
import { ImportNotice } from "./import-notice";
import { useDownloadZip } from "../hooks/use-download-zip";
import { useLinkedChat } from "../hooks/use-linked-chat";
import { usePaneShare } from "../hooks/use-pane-share";
import { useChatPanelStore } from "../store/use-chat-panel-store";
import { SecurityScanDialog } from "@/features/security/components/security-scan-dialog";
import { useProject } from "../hooks/use-projects";
import { useFiles } from "../hooks/use-files";
import { useFileUpload } from "../hooks/use-file-upload";
import { useRunState } from "@/features/conversations/hooks/use-conversations";
import { useQuietChat } from "@/features/conversations/hooks/use-quiet-chat";
import { useChatStore } from "@/features/conversations/store/use-chat-store";
import { useBuildSignals } from "@/hooks/use-build-signals";
import { useOpenedOnce } from "@/hooks/use-opened-once";
import { useWantedOrIdle } from "@/hooks/use-wanted-or-idle";
import { hasRootPackageJson } from "@/features/sandbox-preview/utils/file-tree";
import { useProjectRename } from "../hooks/use-project-rename";
import { DeleteProjectDialog, ProjectActionsMenu } from "./project-actions";
import { PublishedMenu } from "@/features/showcase/components/published-menu";
import { useOwnEntry } from "@/features/showcase/hooks/use-showcase";
import { useProjectIntegrations } from "@/features/integrations/components/project-integrations-context";
import { ReportProblemDialog } from "@/features/feedback/components/report-problem-dialog";
import {
  type IdeView,
  loadIdeSession,
  restorableTabs,
  saveIdeSession,
} from "../utils/ide-session";
import { activeViewFor, buildMayOpenPreview, visibleViews } from "../utils/workspace-mode";
import { useWorkspaceMode } from "@/features/settings/hooks/use-workspace-mode";

/** Shown when Code opens before the editor's code is here. */
const EditorLoading = () => (
  <div className="flex h-full items-center justify-center gap-2 text-[13.5px] text-muted-foreground">
    <LoaderIcon aria-hidden="true" className="size-4 animate-spin" />
    <p role="status">Opening the editor…</p>
  </div>
);
const EditorView = dynamic(
  () => import("@/features/editor/components/editor-view").then((mod) => mod.EditorView),
  { ssr: false, loading: EditorLoading },
);
// These stay out of the project page until they are opened.
const AppMap = dynamic(() => import("@/features/app-map/components/app-map").then((mod) => mod.AppMap), { ssr: false });
const SourceControlPane = dynamic(
  () => import("./source-control-pane").then((mod) => mod.SourceControlPane),
  { ssr: false },
);
const PublishDialog = dynamic(
  () => import("@/features/showcase/components/publish-dialog").then((mod) => mod.PublishDialog),
  { ssr: false },
);
const EnvVarsDialog = dynamic(() => import("./env-vars-dialog").then((mod) => mod.EnvVarsDialog), { ssr: false });
const ProjectSkillsDialog = dynamic(
  () => import("@/features/skills/components/project-skills-panel").then((mod) => mod.ProjectSkillsDialog),
  { ssr: false },
);

const MIN_SIDEBAR_WIDTH = 200;
const MAX_SIDEBAR_WIDTH = 800;
const DEFAULT_SIDEBAR_WIDTH = 232;
const DEFAULT_MAIN_SIZE = 808;
/** On phones the explorer stands above the editor. */
const STACKED_SIZES = [316, 414];

const noopSubscribe = () => () => {};

const VIEW_TABS = [
  { view: "chat", label: "Chat", glyph: "needsYou" },
  { view: "board", label: "Board", glyph: "swarm" },
  { view: "editor", label: "Code", glyph: "files" },
  { view: "preview", label: "Preview", glyph: "preview" },
  { view: "map", label: "Map", glyph: "plan" },
] as const;

const Tab = ({
  label,
  isActive,
  onClick,
  onReach,
}: {
  label: string;
  isActive: boolean;
  onClick: () => void;
  /** The pointer or the focus is on the tab. */
  onReach?: () => void;
}) => (
  <button
    type="button"
    role="tab"
    aria-selected={isActive}
    onClick={onClick}
    onPointerEnter={onReach}
    onFocus={onReach}
    className={cn(underlineTabClassName, "text-[15px]")}
  >
    {label}
  </button>
);

/**
 * The arrow keys select a tab by moving focus to it. Focus that comes back from a closed dialog must
 * not select: it would undo "Show source control" from the command palette.
 */
const keepTabOnReturn = (event: FocusEvent<HTMLButtonElement>) => {
  if (!event.currentTarget.parentElement?.contains(event.relatedTarget)) event.preventDefault();
};

/** The quiet actions of the top bar: plain words. */
const WORD = "flex h-8 items-center rounded-sm px-[9px] text-[13.5px] font-medium text-muted-foreground outline-none transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring data-[state=open]:bg-muted data-[state=open]:text-foreground";
const MENU_ROW = "h-9 justify-start gap-2.5 px-2.5 text-[13.5px] [&_svg]:text-muted-foreground";
const SHEET_ROW = "h-11 justify-start gap-3.5 rounded-[10px] px-3 text-[15px] has-[>svg]:px-3 [&_svg]:text-muted-foreground [&_svg:not([class*='size-'])]:size-5";
const SHEET_LINE = "mx-3 my-1.5 w-auto!";
/** The one strong button of the bar; sun yellow by night, as on the landing page. */
const PUBLISH = "gap-[7px] rounded-sm text-[13.5px] font-semibold dark:bg-scene-sun dark:text-scene-night dark:hover:bg-scene-sun/90";
/**
 * Integrations, Skills and Export are words where there is room and one menu where there is not, so
 * the project's name can be read at every width. "Needs you" and the board's extra controls take
 * room of their own.
 */
const roomFor = (wide: boolean) => wide
  ? {
      words: "hidden @min-[64.5rem]/ide:contents [nav:has([data-needs-you])_&]:@max-[67.5rem]/ide:hidden",
      menu: "@min-[64.5rem]/ide:hidden [nav:has([data-needs-you])_&]:@max-[67.5rem]/ide:grid",
    }
  : {
      words: "hidden @min-[65rem]/ide:contents [nav:has([data-needs-you])_&]:@max-[78rem]/ide:hidden",
      menu: "@min-[65rem]/ide:hidden [nav:has([data-needs-you])_&]:@max-[78rem]/ide:grid",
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
  const mapOpened = useOpenedOnce(activeView === "map");
  // The editor is large, so it waits for its turn unless Code is what the user sees or is about to
  // open. While hydrating, the view the user left the project on is not known yet.
  const hydrated = useSyncExternalStore(noopSubscribe, () => true, () => false);
  const [codeReached, setCodeReached] = useState(false);
  const reachCode = () => setCodeReached(true);
  const editorMounted = useWantedOrIdle(codeReached || (hydrated && activeView === "editor"));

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
  const openFile = useEditorStore((state) => state.openFile);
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
  useLinkedChat(projectId, useCallback(() => {
    if (isCompact) setSelectedView("chat");
  }, [isCompact]));
  const [explorerView, setExplorerView] = useState("files");
  const [publishDialogOpen, setPublishDialogOpen] = useState(false);
  const [skillsDialogOpen, setSkillsDialogOpen] = useState(false);
  const skillsDialogOpened = useOpenedOnce(skillsDialogOpen);
  // Dialogs of the phone menu. Wider screens have both under their buttons.
  const [exportOpen, setExportOpen] = useState(false);
  const exportOpened = useOpenedOnce(exportOpen);
  const [shareOpen, setShareOpen] = useState(false);
  const shareOpened = useOpenedOnce(shareOpen);
  const [actionsOpen, setActionsOpen] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const actionsTrigger = useRef<HTMLButtonElement>(null);
  /** The same menu's trigger on laptops. */
  const moreTrigger = useRef<HTMLButtonElement>(null);
  const [moreOpen, setMoreOpen] = useState(false);
  const pendingAction = useRef<(() => void) | null>(null);
  const commands = useCommandPalette((state) => state.commands);
  const { quiet } = useQuietChat();
  const openFind = useChatStore((state) => state.openFind);
  const closeForAction = (action: () => void) => {
    pendingAction.current = action;
    setActionsOpen(false);
    setMoreOpen(false);
  };
  const runPendingAction = (event: Event, trigger: HTMLButtonElement | null) => {
    const action = pendingAction.current;
    if (!action) return;
    // Return focus before the next dialog takes it (#317).
    event.preventDefault();
    pendingAction.current = null;
    trigger?.focus();
    action();
  };
  const room = roomFor(mode === "ide");
  const { openIntegrations } = useProjectIntegrations();
  const entry = useOwnEntry(projectId);
  const rename = useProjectRename(project);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [envVarsOpen, setEnvVarsOpen] = useState(false);
  const envVarsOpened = useOpenedOnce(envVarsOpen);
  const zipExport = useDownloadZip(projectId);
  const { isHidden: isChatHidden, setHidden: setChatHidden } = useChatPanelStore();
  const explorerPane = usePaneShare(projectId, "explorerShare", [DEFAULT_SIDEBAR_WIDTH, DEFAULT_MAIN_SIZE]);
  const router = useRouter();
  const { resolvedTheme, setTheme } = useTheme();
  const toggleTheme = () => setTheme(resolvedTheme === "dark" ? "light" : "dark");
  const themeToggle = (
    <Button
      variant="ghost"
      size="icon-sm"
      className="rounded-sm text-muted-foreground"
      onClick={toggleTheme}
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
  const openInCode = (fileId: Id<"files">) => {
    openFile(projectId, fileId, { pinned: true });
    openCode();
  };
  const showChat = () => {
    if (isCompact) selectView("chat");
    else setChatHidden(false);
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
    publish: entry === null ? () => setPublishDialogOpen(true) : null,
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
        entry={entry}
      />
      {skillsDialogOpened && (
        <ProjectSkillsDialog
          projectId={projectId}
          open={skillsDialogOpen}
          onOpenChange={setSkillsDialogOpen}
        />
      )}
      {envVarsOpened && (
        <EnvVarsDialog
          projectId={projectId}
          open={envVarsOpen}
          onOpenChange={setEnvVarsOpen}
        />
      )}
      {exportOpened && (
        <ExportPopover projectId={projectId} registerCommands={false} dialog={{ open: exportOpen, onOpenChange: setExportOpen }} />
      )}
      {shareOpened && <SharePopover projectId={projectId} dialog={{ open: shareOpen, onOpenChange: setShareOpen }} />}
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
    <div className="@container/ide h-full flex flex-col">
      {project && <ImportNotice project={project} onAddVariables={() => setEnvVarsOpen(true)} />}
      {/* ─── Top bar ─── */}
      <nav className="shrink-0 h-14 @min-[48.5rem]/ide:h-13 flex items-center border-b bg-background pr-1 @min-[48.5rem]/ide:pr-3.5">
        {/* The logo stands above the chat, and here while the chat is not beside the work. */}
        {!isMobile && (isCompact || isChatHidden) && (
          <Link href="/" className="grid h-full w-11 shrink-0 place-items-center outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
            <CodenayaLogo size={22} />
          </Link>
        )}
        {/* Brings back the desktop chat panel after "Toggle chat panel". */}
        {!isCompact && isChatHidden && (
          <button
            onClick={() => setChatHidden(false)}
            aria-label="Show chat panel"
            title="Show chat panel"
            className="mr-2 grid size-8 shrink-0 place-items-center rounded-sm text-muted-foreground hover:text-foreground hover:bg-muted transition-colors"
          >
            <PanelLeftOpenIcon aria-hidden="true" className="size-4" />
          </button>
        )}
        <CoverLandscape seed={projectId} edge="right" className="h-full w-19 shrink-0 @min-[56rem]/ide:w-32" />
        <div className="ml-1 flex min-w-0 flex-1 items-center @min-[48.5rem]/ide:flex-initial">
          {rename.isRenaming ? (
            <input
              {...rename.inputProps}
              type="text"
              className="h-8 w-full min-w-0 @min-[48.5rem]/ide:w-52 rounded-md bg-transparent px-1 text-base font-semibold tracking-[-0.01em] text-foreground outline-none ring-inset focus:ring-1 focus:ring-ring aria-invalid:ring-destructive"
            />
          ) : (
            <button
              onClick={rename.start}
              title={project?.name}
              className="min-w-0 truncate rounded-md text-left text-base leading-8 font-semibold tracking-[-0.01em] text-foreground outline-none ring-inset focus-visible:ring-2 focus-visible:ring-ring max-md:min-h-11"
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
                  className="hidden @min-[48.5rem]/ide:grid h-8 w-6 shrink-0 place-items-center rounded-md text-muted-foreground hover:text-foreground hover:bg-muted transition-colors"
                >
                  <ChevronDownIcon className="size-[15px]" />
                </button>
              }
            />
          )}

          {/* Save status. Phones keep the room for the name, and so does "Needs you". */}
          {project?.importStatus === "importing" ? (
            <Tooltip>
              <TooltipTrigger asChild>
                <LoaderIcon className="ml-1 hidden @min-[48.5rem]/ide:block size-3.5 text-muted-foreground animate-spin shrink-0" />
              </TooltipTrigger>
              <TooltipContent>Importing...</TooltipContent>
            </Tooltip>
          ) : (
            <Tooltip>
              <TooltipTrigger asChild>
                <CloudCheckIcon className="ml-0.5 hidden @min-[56rem]/ide:block size-3.5 text-muted-foreground shrink-0 [nav:has([data-needs-you])_&]:@max-[70rem]/ide:hidden" />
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

        {/* View tabs (phones use the bottom tab bar; desktops keep
            the chat beside them, so they only switch Code / Preview / Map) */}
        {!isMobile && viewTabs.length > 1 && (
          <div role="tablist" aria-label="Workspace views" className="ml-3 flex shrink-0 self-stretch">
            {viewTabs.map(({ view, label }) => (
              <Tab
                key={view}
                label={label}
                isActive={activeView === view}
                onClick={() => selectView(view)}
                onReach={view === "editor" ? reachCode : undefined}
              />
            ))}
          </div>
        )}

        <div className="ml-auto hidden @min-[48.5rem]/ide:flex items-center shrink-0 pl-2">
          {mode !== "ide" && (
            <button onClick={openCode} aria-label="Open code for this session" title="Open code for this session" className={WORD}>
              Open code
            </button>
          )}
          <div className={room.words}>
            <button onClick={() => openIntegrations()} className={WORD}>Integrations</button>
            <button onClick={() => setSkillsDialogOpen(true)} className={WORD}>Skills</button>
            <ExportPopover projectId={projectId} fallbackAnchorRefs={[moreTrigger, actionsTrigger]} className={WORD} />
          </div>
          <Popover open={moreOpen} onOpenChange={setMoreOpen}>
            <PopoverTrigger asChild>
              <button
                ref={moreTrigger}
                aria-label="More actions"
                title="More actions"
                className={cn("grid size-8 place-items-center rounded-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground", room.menu)}
              >
                <MoreHorizontalIcon aria-hidden="true" className="size-4" />
              </button>
            </PopoverTrigger>
            <PopoverContent
              align="end"
              className="flex w-60 flex-col p-1.5"
              onCloseAutoFocus={(event) => runPendingAction(event, moreTrigger.current)}
            >
              <Button variant="ghost" className={MENU_ROW} onClick={() => closeForAction(openIntegrations)}>
                <Glyph name="connections" /> Integrations
              </Button>
              <Button variant="ghost" className={MENU_ROW} onClick={() => closeForAction(() => setSkillsDialogOpen(true))}>
                <Glyph name="skills" /> Skills
              </Button>
              <ExportPopover projectId={projectId} registerCommands={false} trigger={
                <Button variant="ghost" className={MENU_ROW}><Glyph name="github" /> Export</Button>
              } />
            </PopoverContent>
          </Popover>
          <SharePopover projectId={projectId} className={WORD} />
          {entry && (
            <PublishedMenu
              showcaseId={entry._id}
              changed={entry.changed}
              unreadComments={entry.unreadComments}
              onUpdate={() => setPublishDialogOpen(true)}
              className="mr-2 ml-2.5 flex h-8 items-center gap-[7px] rounded-sm border border-input px-3 text-[13.5px] font-semibold transition-colors hover:bg-muted"
            />
          )}
          {entry === null && (
            <Button size="sm" className={cn(PUBLISH, "mr-2 ml-2.5 has-[>svg]:pr-[13px] has-[>svg]:pl-[11px]")} onClick={() => setPublishDialogOpen(true)}>
              <Glyph name="publish" size={15} />
              Publish
            </Button>
          )}
          <NeedsYouSlot bar="project" />
          {themeToggle}
          <HelpMenu className="size-8" />
          <span className="ml-1.5 flex"><UserMenu avatarClassName="size-7" /></span>
        </div>
        <div className={cn("ml-auto flex items-center shrink-0 pl-2 @min-[48.5rem]/ide:hidden", rename.isRenaming && "hidden")}>
          <NeedsYouSlot bar="project" />
          {/* 36 px to look at, 44 px to hit. */}
          {entry && (
            <PublishedMenu
              showcaseId={entry._id}
              changed={entry.changed}
              unreadComments={entry.unreadComments}
              onUpdate={() => setPublishDialogOpen(true)}
              compact
              className="relative mr-0.5 ml-1 flex h-9 shrink-0 items-center gap-1.5 rounded-sm border border-input px-2.5 text-[13.5px] font-semibold before:absolute before:-inset-y-1 before:inset-x-0"
            />
          )}
          {entry === null && (
            <Button size="sm" className={cn(PUBLISH, "relative mr-0.5 ml-1 h-9 pr-[13px] pl-[11px] before:absolute before:-inset-y-1 before:inset-x-0")} onClick={() => setPublishDialogOpen(true)}>
              Publish
            </Button>
          )}
          <Sheet open={actionsOpen} onOpenChange={setActionsOpen}>
            <SheetTrigger asChild>
              <Button ref={actionsTrigger} variant="ghost" size="icon" className="size-11 text-muted-foreground" aria-label="More actions">
                <MoreHorizontalIcon aria-hidden="true" />
              </Button>
            </SheetTrigger>
            <SheetContent
              side="bottom"
              className="max-h-[85dvh] overflow-y-auto gap-0 rounded-t-xl pb-[max(1rem,env(safe-area-inset-bottom))]"
              onCloseAutoFocus={(event) => runPendingAction(event, actionsTrigger.current)}
            >
              <SheetHeader>
                <SheetTitle className="text-xl tracking-[-0.02em]">Project menu</SheetTitle>
                <SheetDescription className="break-words">{project?.name}</SheetDescription>
              </SheetHeader>
              <div className="flex flex-col px-2">
                <Button variant="ghost" className={SHEET_ROW} asChild>
                  <Link href="/"><CodenayaLogo size={20} decorative /> All projects</Link>
                </Button>
                <Separator className={SHEET_LINE} />
                <Button variant="ghost" className={SHEET_ROW} onClick={() => closeForAction(openIntegrations)}>
                  <Glyph name="connections" size={20} /> Integrations
                </Button>
                <Button variant="ghost" className={SHEET_ROW} onClick={() => closeForAction(() => setSkillsDialogOpen(true))}>
                  <Glyph name="skills" size={20} /> Skills
                </Button>
                <Button variant="ghost" className={SHEET_ROW} onClick={() => closeForAction(() => setExportOpen(true))}>
                  <Glyph name="github" size={20} /> Export
                </Button>
                <Button variant="ghost" className={SHEET_ROW} disabled={!commands["version-history"]} onClick={() => closeForAction(() => commands["version-history"]?.())}>
                  <Glyph name="checkpoint" size={20} /> Version history
                </Button>
                {mode !== "ide" && (
                  <Button variant="ghost" className={SHEET_ROW} onClick={() => closeForAction(openCode)}>
                    <CodeIcon aria-hidden="true" /> Open code for this session
                  </Button>
                )}
                <Separator className={SHEET_LINE} />
                <Button variant="ghost" className={SHEET_ROW} onClick={() => closeForAction(() => setShareOpen(true))}>
                  <Share2Icon aria-hidden="true" /> Share
                </Button>
                {entry && (
                  <PublishedMenu showcaseId={entry._id} changed={entry.changed} unreadComments={entry.unreadComments} onUpdate={() => closeForAction(() => setPublishDialogOpen(true))} trigger={<Button variant="ghost" className={SHEET_ROW}><Glyph name="publish" size={20} /> Showcase</Button>} />
                )}
                {([
                  ["past-conversations", "Past conversations", HistoryIcon],
                  ["new-conversation", "New conversation", PlusIcon],
                  ["new-lead-chat", "New lead chat", NetworkIcon],
                ] as const).map(([id, label, Icon]) => (
                  <Button key={id} variant="ghost" className={SHEET_ROW} disabled={!commands[id]} onClick={() => closeForAction(() => commands[id]?.())}>
                    <Icon aria-hidden="true" /> {label}
                  </Button>
                ))}
                <Button variant="ghost" className={SHEET_ROW} disabled={!openFind} onClick={() => closeForAction(() => { selectView("chat"); openFind?.(); })}>
                  <SearchIcon aria-hidden="true" /> Find in this chat
                </Button>
                <Button variant="ghost" className={SHEET_ROW} aria-pressed={quiet} disabled={!commands["quiet-chat"]} onClick={() => commands["quiet-chat"]?.()}>
                  <ListXIcon aria-hidden="true" /> Hide technical steps
                  <span aria-hidden="true" className="ml-auto font-normal text-muted-foreground">{quiet ? "On" : "Off"}</span>
                </Button>
                <Separator className={SHEET_LINE} />
                {project && (
                  <ProjectActionsMenu project={project}
                    onRename={() => closeForAction(rename.start)}
                    onDelete={() => closeForAction(() => setDeleteOpen(true))}
                    trigger={<Button variant="ghost" className={SHEET_ROW}><SettingsIcon aria-hidden="true" /> Project actions</Button>}
                  />
                )}
                <Button variant="ghost" className={SHEET_ROW} aria-label="Toggle theme" onClick={toggleTheme}>
                  <MoonIcon aria-hidden="true" className="dark:hidden" />
                  <SunIcon aria-hidden="true" className="hidden dark:block" />
                  Theme
                  <span className="ml-auto font-normal text-muted-foreground dark:hidden">Day</span>
                  <span className="ml-auto hidden font-normal text-muted-foreground dark:inline">Night</span>
                </Button>
                <HelpMenu trigger={<Button variant="ghost" className={SHEET_ROW}><CircleHelpIcon aria-hidden="true" /> Help</Button>} />
                <Button variant="ghost" className={SHEET_ROW} asChild>
                  <Link href={ACCOUNT_SETTINGS_URL}><UserIcon aria-hidden="true" /> Account</Link>
                </Button>
                <Button variant="ghost" className={SHEET_ROW} onClick={() => closeForAction(() => setReportOpen(true))}>
                  <MessageSquareWarningIcon aria-hidden="true" /> Report a problem
                </Button>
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
            <div className="h-full bg-sidebar flex flex-col overflow-hidden relative">
              <ConversationSidebar projectId={projectId} actionsInSheet />
            </div>
          </div>
        )}
        {mode === "ide" && (
        <div
          className={cn(
            "absolute inset-0 flex transition-none",
            activeView !== "editor" && "invisible"
          )}
          onDoubleClick={isMobile ? undefined : explorerPane.onDoubleClick}
        >
          {/* Phones stack the explorer above the editor. */}
          <Panes
            key={isMobile ? "stacked" : "side-by-side"}
            vertical={isMobile}
            {...(isMobile ? { defaultSizes: STACKED_SIZES } : explorerPane.panes)}
          >
            <Allotment.Pane
              snap
              minSize={MIN_SIDEBAR_WIDTH}
              maxSize={MAX_SIDEBAR_WIDTH}
              preferredSize={isMobile ? STACKED_SIZES[0] : DEFAULT_SIDEBAR_WIDTH}
            >
              <div className={cn("h-full bg-background overflow-hidden flex flex-col", isMobile ? "border-b" : "border-r")}>
                <Tabs value={explorerView} onValueChange={setExplorerView} className="min-h-0 flex-1 gap-0">
                  <TabsPrimitive.List aria-label="Explorer views" className="flex h-11 shrink-0 border-b px-[7px] md:h-[37px]">
                    <TabsPrimitive.Trigger value="files" onFocus={keepTabOnReturn} className={cn(underlineTabClassName, "text-[13.5px]")}>Files</TabsPrimitive.Trigger>
                    <TabsPrimitive.Trigger value="source-control" onFocus={keepTabOnReturn} className={cn(underlineTabClassName, "text-[13.5px]")}>Source control</TabsPrimitive.Trigger>
                  </TabsPrimitive.List>
                  <TabsContent value="files" className="flex min-h-0 flex-col">
                    <FileExplorer projectId={projectId} upload={uploads.upload} />
                  </TabsContent>
                  <TabsContent value="source-control" className="flex min-h-0 flex-col">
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
            </Allotment.Pane>
            <Allotment.Pane>
              <div className="h-full bg-background overflow-hidden flex flex-col relative">
                {editorMounted ? <EditorView projectId={projectId} /> : <EditorLoading />}
              </div>
            </Allotment.Pane>
          </Panes>
        </div>
        )}
        {mode === "board" && (
          <div
            className={cn(
              "absolute inset-0 flex flex-col",
              activeView !== "board" && "invisible"
            )}
          >
            <ProjectSwarmBoard projectId={projectId} onShowChat={showChat} />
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
              onOpenFile={openInCode}
              onShowChat={showChat}
              onOpenEnvVars={() => setEnvVarsOpen(true)}
            />
          )}
        </div>
        {mapOpened && (
          <div className={cn("absolute inset-0 flex flex-col bg-background", activeView !== "map" && "invisible")}>
            <AppMap
              projectId={projectId}
              visible={activeView === "map"}
              onOpenFile={openInCode}
              onShowChat={showChat}
            />
          </div>
        )}
      </div>

      {/* ─── Phone tab bar ─── */}
      {isMobile && (
        <div
          role="tablist"
          aria-label="Workspace views"
          // Toasts keep clear of it, and of the message box on Chat: see ui/sonner.tsx.
          data-phone-tabs={activeView}
          className={cn(
            "shrink-0 grid border-t bg-background pb-[env(safe-area-inset-bottom)]",
            viewTabs.length === 2 ? "grid-cols-2" : viewTabs.length === 3 ? "grid-cols-3" : "grid-cols-4"
          )}
        >
          {viewTabs.map(({ view, label, glyph }) => (
            <button
              key={view}
              type="button"
              role="tab"
              aria-selected={activeView === view}
              onClick={() => selectView(view)}
              onPointerEnter={view === "editor" ? reachCode : undefined}
              onFocus={view === "editor" ? reachCode : undefined}
              className="relative flex h-[57px] flex-col items-center justify-center gap-[5px] text-xs font-medium text-muted-foreground outline-none select-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring before:absolute before:-top-px before:h-0.5 before:w-11 aria-selected:font-semibold aria-selected:text-foreground aria-selected:before:bg-foreground"
            >
              <Glyph name={glyph} size={20} />
              {label}
            </button>
          ))}
        </div>
      )}
    </div>
    </>
  );
};
