"use client";

import {
  useState,
  useSyncExternalStore,
  useEffect,
  useLayoutEffect,
  useCallback,
  useMemo,
  useRef,
  type ReactNode,
  type RefObject,
} from "react";
import dynamic from "next/dynamic";
import { toast } from "sonner";
import { Allotment } from "allotment";
import {
  ChevronDownIcon,
  TerminalSquareIcon,
  AlertTriangleIcon,
  RefreshCwIcon,
  RotateCwIcon,
  ServerIcon,
  BoxIcon,
  LockIcon,
  KeyRoundIcon,
  PowerOffIcon,
  EraserIcon,
  PencilIcon,
  PinIcon,
  WrenchIcon,
} from "lucide-react";

import { useSandbox } from "@/features/sandbox-preview/hooks/use-sandbox";
import { useEsbuildRecovery } from "@/features/sandbox-preview/hooks/use-esbuild-recovery";
import { useWebContainer } from "@/features/webcontainer-preview/hooks/use-webcontainer";
import { Panes } from "./panes";
import { PreviewAddress, previewAddressUrl } from "./preview-address";
import { PreviewSelectToggle } from "./preview-select-toggle";
import { expoGoUrl, OpenOnPhonePopover } from "@/features/sandbox-preview/components/open-on-phone-popover";
import { logsAfterClear } from "@/features/sandbox-preview/utils/cleared-logs";
import { PreviewPane, type PreviewPaneTab } from "@/features/sandbox-preview/components/preview-pane";
import { useAppActivity } from "@/features/sandbox-preview/hooks/use-app-activity";
import { PreviewBuilding } from "@/features/sandbox-preview/components/preview-building";
import { liveStepLabel } from "@/features/conversations/components/agent-run";
import { CodenayaLogo } from "@/components/codenaya-logo";
import { Shimmer } from "@/components/ai-elements/shimmer";
import { PreviewBootSteps } from "@/features/sandbox-preview/components/preview-boot-steps";
import {
  PreviewTerminalStrip,
  usePreviewTerminal,
} from "@/features/sandbox-preview/components/preview-terminal-strip";
import {
  PREVIEW_BAR_ICON,
  PREVIEW_DEVICE_WIDTHS,
  PreviewDeviceToggle,
  usePreviewDevice,
  type PreviewDevice,
} from "@/features/sandbox-preview/components/preview-device-toggle";
import { PreviewFrame, PreviewZoomItems } from "@/features/sandbox-preview/components/preview-zoom";
import type { PreviewZoom } from "@/features/sandbox-preview/utils/preview-zoom";
import type { SandboxErrorKind } from "@/features/sandbox-preview/utils/sandbox-error";
import { buildFlatFileList, hasRootPackageJson, hasStarterPage, isUntouchedStarter } from "@/features/sandbox-preview/utils/file-tree";
import { detectFrameworkFromFiles } from "@/features/sandbox-preview/utils/dev-command";
import { needsSandbox } from "@/features/sandbox-preview/utils/framework";
import type { BootHistory, BootPhase } from "@/features/sandbox-preview/utils/boot-phase";
import { NOTHING_TO_PREVIEW, bootPlan } from "@/features/sandbox-preview/utils/boot-plan";
import { activeSetup } from "@/features/sandbox-preview/utils/project-setup";
import { untouchedTemplate } from "@/features/templates/template-pictures";
import { startFailure } from "@/features/sandbox-preview/utils/start-failure";
import {
  MAX_ERROR_TEXT,
  appErrorKey,
  bannerError,
  buildFixPrompt,
  createAutoFixer,
  isAppStartFailure,
  mergeAppError,
  trackFixAttempts,
  type AppError,
  type FixAttempts,
} from "@/features/sandbox-preview/utils/app-error";
import { MAX_SELECTED_ELEMENTS, selectedElementSchema } from "@/features/conversations/selected-elements";
import type { PickedSources } from "@/features/app-map/components/element-origin";
import { addChatElement } from "@/features/conversations/store/chat-drafts";
import {
  PREVIEW_MESSAGE_SOURCE,
  PREVIEW_PROTOCOL_VERSION,
  previewTargetOrigin,
  routePreviewMessage,
  readPreviewMessage,
} from "@/features/sandbox-preview/utils/preview-bridge";
import { hookReloadDelay, isHookError } from "@/features/sandbox-preview/utils/hook-reload";
import { RUN_END_RELOAD_LIMIT_MS, needsRunEndReload } from "@/features/sandbox-preview/utils/run-end-reload";
import {
  TRANSIENT_ERROR_IDLE_MS,
  transientErrorCover,
  type TransientErrorCover,
} from "@/features/sandbox-preview/utils/transient-error-cover";
import {
  MAX_FIX_ATTEMPTS,
  PreviewErrorBanner,
} from "@/features/sandbox-preview/components/preview-error-banner";
import { usePublishPreviewErrors } from "@/features/sandbox-preview/hooks/use-preview-errors";

import { Button } from "@/components/ui/button";
import { ButtonGroup } from "@/components/ui/button-group";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useIsMobile } from "@/hooks/use-mobile";
import { cn } from "@/lib/utils";
import { showPinnedPages } from "@/features/pinned-pages/pinned-pages";

import { useProject, useProjectCover, useRecordFirstPreviewShown } from "../hooks/use-projects";
import { useFilesWithContent } from "../hooks/use-files";
import { useRestartOnSetup } from "../hooks/use-restart-on-setup";
import { isPreviewOnScreen, markPreviewOpened } from "../utils/first-run";
import { previewEngineUrl } from "../utils/preview-engine";
import { useActiveRun, useRunState } from "@/features/conversations/hooks/use-conversations";
import {
  useChatSendBlock,
  useQueueChatMessage,
  useUnqueueChatMessage,
  type QueuedMessage,
} from "@/features/conversations/hooks/use-queue-chat-message";
import {
  usePublicEnvVars,
  useWithheldSecretCount,
} from "@/features/integrations/hooks/use-integrations";
import { useSketch } from "@/features/genesis/hooks/use-sketch";
import { usePathname, useSearchParams } from "next/navigation";

import { Id } from "../../../../convex/_generated/dataModel";

const PreviewNotes = dynamic(
  () => import("@/features/sandbox-preview/components/preview-notes").then((mod) => mod.PreviewNotes),
  { ssr: false },
);

const SketchCover = dynamic(() => import("@/features/genesis/components/sketch-cover"), { ssr: false });

const ElementOrigin = dynamic(
  () => import("@/features/app-map/components/element-origin").then((mod) => mod.ElementOrigin),
  { ssr: false },
);

const ProjectSetupDialog = dynamic(
  () => import("./project-setup-dialog").then((mod) => mod.ProjectSetupDialog),
  { ssr: false },
);

const PinnedPagesDialog = dynamic(
  () => import("@/features/pinned-pages/components/pinned-pages-dialog").then((mod) => mod.PinnedPagesDialog),
  { ssr: false },
);

const subscribeOrigin = () => () => {};

type PreviewEngine = "sandbox" | "webcontainer";

const WAITING_FOR_BUILD = "Waiting for the first build";

/** How long an error must stay shown after a run before it is fixed without a click. */
const AUTO_FIX_DELAY_MS = 3000;
/**
 * How long after a run its errors are fixed without a click: long enough for
 * a reinstall to fail. A file edit after the run ends disarms it sooner.
 */
const AUTO_FIX_WINDOW_MS = 2 * 60_000;
/**
 * How long a first build's files must stay unchanged before its sandbox boots
 * (#486): the sandbox route's reinstall debounce, so install and the dev
 * server don't start against a burst of writes. The run's end boots it anyway,
 * and an untouched starter doesn't wait.
 */
const FIRST_BOOT_QUIET_MS = 2000;
/** How long the preview has to say it cleared its saved data. */
const CLEAR_DATA_TIMEOUT_MS = 5000;

export const PreviewView = ({
  projectId,
  firstBuild,
  visible,
  onOpenEnvVars,
  onElementPicked,
  onOpenFile,
  onShowChat,
}: {
  projectId: Id<"projects">;
  /** Its tab is on screen; the IDE keeps it mounted, invisible, behind others. */
  visible: boolean;
  /** The agent is writing a new project's first build (see ProjectIdView). */
  firstBuild: boolean;
  /** Opens the env vars dialog, which ProjectIdView owns so the palette can open it too. */
  onOpenEnvVars: () => void;
  onElementPicked: () => void;
  onOpenFile: (fileId: Id<"files">) => void;
  onShowChat: () => void;
}) => {
  const origin = useSyncExternalStore(subscribeOrigin, () => window.location.origin, () => "");
  const pathname = usePathname();
  const searchParams = useSearchParams();
  
  const loaded = useFilesWithContent(projectId);
  const refused = typeof loaded === "string" ? loaded : null;
  const files = typeof loaded === "string" ? undefined : loaded;
  const [terminalChoice, setTerminalChoice] = usePreviewTerminal();
  // "Show logs" means the logs, so each opening starts there.
  const [paneTab, setPaneTab] = useState<PreviewPaneTab>("logs");
  // The output when Clear was pressed; kept here so it outlives Hide logs (#480).
  const [clearedLogs, setClearedLogs] = useState("");
  const [refreshKey, setRefreshKey] = useState(0);
  const refreshKeyRef = useRef(refreshKey);
  const [device, setDevice] = usePreviewDevice();
  const [zoom, setZoom] = useState<PreviewZoom>(1);
  const isMobile = useIsMobile();
  
  // URL dictates isolation mode via next.config.ts conditional headers
  const engineParam = searchParams.get("engine") as PreviewEngine | null;
  const requestedEngine = engineParam === "webcontainer" ? "webcontainer" : "sandbox";
  const framework = useMemo(
    () => detectFrameworkFromFiles(files ? buildFlatFileList(files) : []),
    [files],
  );
  const template = useMemo(
    // An uploaded picture is not in the flat list, and is a change too.
    () => untouchedTemplate(files && !files.some((file) => file.storageId) ? buildFlatFileList(files) : []),
    [files],
  );
  const lastPicture = useProjectCover(projectId);
  const sandboxOnly = needsSandbox(framework);
  const activeEngine = sandboxOnly ? "sandbox" : requestedEngine;
  // Opened from a project that used the in-browser engine, without a page load in
  // between: that page's COEP header would block the sandbox's frame.
  const isolated = useSyncExternalStore(subscribeOrigin, () => window.crossOriginIsolated, () => false);
  const needsSandboxReload = activeEngine === "sandbox" && (isolated || requestedEngine === "webcontainer");

  // During the first build the E2B sandbox boots once package.json exists and
  // the files have gone quiet (#486), so it is warm when the run ends: later
  // files reach it through the file sync, and a changed package.json re-runs
  // the install (#254). WebContainer starts over for that, so it still waits
  // for the run to end.
  // Loading until the shell's own run state is in too: `firstBuild` is set from it.
  const liveRun = useActiveRun(projectId);
  const activeRun = useRunState(projectId) && liveRun;
  const hasPackageJson = files ? hasRootPackageJson(files) : false;
  // Both latched, and only once there is something to boot: a project without a
  // package.json reads as a first build on every run, and holding a booted
  // engine again would kill it.
  const project = useProject(projectId);
  const savedStart = activeSetup(project?.settings)?.devCommand;
  const canBoot = useMemo(
    () => bootPlan(files ? buildFlatFileList(files).map((file) => file.path) : [], savedStart) !== "none",
    [files, savedStart],
  );
  const [bootReleased, setBootReleased] = useState(false);
  if (!bootReleased && activeRun !== undefined && !firstBuild && canBoot) setBootReleased(true);
  const [sandboxWarmed, setSandboxWarmed] = useState(false);
  // No burst to wait out while the starter is as it was seeded (#338).
  if (!sandboxWarmed && firstBuild && hasPackageJson && files && project?.firstBuildPending && isUntouchedStarter(files, project._creationTime)) {
    setSandboxWarmed(true);
  }
  useEffect(() => {
    if (sandboxWarmed || !firstBuild || !hasPackageJson) return;
    // Restarted by every files update.
    const timer = setTimeout(() => setSandboxWarmed(true), FIRST_BOOT_QUIET_MS);
    return () => clearTimeout(timer);
  }, [files, sandboxWarmed, firstBuild, hasPackageJson]);
  const holdWebContainer = activeRun === undefined || (firstBuild && !bootReleased);
  const holdSandbox = holdWebContainer && !sandboxWarmed;

  const sandbox = useSandbox({
    files,
    enabled: activeEngine === "sandbox" && !holdSandbox && !needsSandboxReload,
    projectId,
  });
  useRestartOnSetup(projectId, sandbox.restart);
  const [setupOpen, setSetupOpen] = useState(false);
  const [pinsOpen, setPinsOpen] = useState(false);

  // WebContainer runs in this page, so it receives only variables already destined
  // for the client bundle. Secrets go to the E2B sandbox, which runs server-side.
  const publicEnv = usePublicEnvVars(projectId);
  const withheldSecretCount = useWithheldSecretCount(projectId);

  const webcontainer = useWebContainer({
    files,
    enabled: activeEngine === "webcontainer" && !holdWebContainer,
    publicEnv,
  });

  const activeInstance = activeEngine === "sandbox" ? sandbox : webcontainer;
  const { status, previewUrl, restart, terminalOutput } = activeInstance;
  const error = refused ?? activeInstance.error;
  const addressUrl = previewAddressUrl(origin, projectId, activeEngine, previewUrl);
  // Select mode (#227) is off whenever the app isn't running, so a restart never leaves it on.
  const [selectChosen, setSelectChosen] = useState(false);
  if (selectChosen && (status !== "running" || !visible)) setSelectChosen(false);
  const [picked, setPicked] = useState<PickedSources | null>(null);
  const selecting = selectChosen && status === "running" && visible;
  // One at a time: a click selects, draws, or uses the app.
  const [notesOpen, setNotesOpen] = useState(false);
  if (notesOpen && (status !== "running" || !visible || selecting)) setNotesOpen(false);
  const toggleNotes = () => {
    setSelectChosen(false);
    setNotesOpen(!notesOpen);
  };
  // A restart empties the output; forget the clear so the new run shows in
  // full even when it repeats the cleared lines (#480).
  if (clearedLogs && !terminalOutput.startsWith(clearedLogs)) setClearedLogs("");
  const errorKind = activeEngine === "sandbox" ? sandbox.errorKind : null;
  const ended = status === "ended";
  // WebContainer has no phase events: booting covers creating it and writing
  // the files, installing covers the install and starting the dev server.
  const bootPhase: BootPhase | null =
    activeEngine === "sandbox"
      ? sandbox.phase
      : webcontainer.status === "installing"
        ? "install"
        : "create";

  // The app's own errors (#223): compile errors from the sandbox's dev server,
  // and runtime errors and Vite overlay errors (#497) posted by the bridge
  // script injected into the preview.
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const postToPreview = useCallback((kind: "select:on" | "select:off" | "data:clear" | "inspect:on" | "inspect:off") => {
    const origin = previewTargetOrigin(previewUrl);
    if (!origin) return;
    iframeRef.current?.contentWindow?.postMessage({
      source: PREVIEW_MESSAGE_SOURCE,
      version: PREVIEW_PROTOCOL_VERSION,
      kind,
    }, origin);
  }, [previewUrl]);
  const sendSelectMode = useCallback(
    () => postToPreview(selecting ? "select:on" : "select:off"),
    [postToPreview, selecting],
  );
  // A page starts with it off, and each load is told again: nothing to say to a frame that is still loading.
  useEffect(() => {
    if (!selecting) return;
    postToPreview("select:on");
    return () => postToPreview("select:off");
  }, [selecting, postToPreview]);
  // The app is another origin, so only its bridge can clear what it saved. Set while waiting for it.
  const clearTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const stopWaitingForClear = useCallback(() => {
    if (clearTimer.current) clearTimeout(clearTimer.current);
    clearTimer.current = null;
  }, []);
  useEffect(() => stopWaitingForClear, [previewUrl, refreshKey, stopWaitingForClear]);
  const clearDataAndReload = () => {
    stopWaitingForClear();
    // A preview started before this bridge, or one that can't verify this page, never answers.
    clearTimer.current = setTimeout(() => {
      clearTimer.current = null;
      toast.error(
        // A WebContainer app without a root index.html has no bridge, and a restart won't add one.
        activeEngine === "webcontainer"
          ? "This preview can't clear its app's saved data from here."
          : "Couldn't clear this app's saved data. Refresh the page and try again. If it still fails, restart the preview.",
      );
    }, CLEAR_DATA_TIMEOUT_MS);
    postToPreview("data:clear");
  };
  // A failed start opens the terminal even when the user keeps it closed, but
  // that isn't saved as their choice: closing it again only lasts for this error.
  const [errorDismissed, setErrorDismissed] = useState(false);
  if (errorDismissed && status !== "error") setErrorDismissed(false);
  const showTerminal =
    terminalChoice === "open" || (status === "error" && !errorDismissed);
  const toggleTerminal = () => {
    setPaneTab("logs");
    if (!showTerminal) return setTerminalChoice("open");
    setTerminalChoice("closed");
    if (status === "error") setErrorDismissed(true);
  };
  // The iframe's latest load, so first_preview_shown waits until it is visible.
  const [loadedPreview, setLoadedPreview] = useState<string | null>(null);
  const previewKey = `${projectId}:${previewUrl}:${refreshKey}`;
  const { activity, silent, receive: receiveActivity, clear: clearActivity } = useAppActivity({
    asking: showTerminal && paneTab !== "logs" && status === "running",
    loaded: loadedPreview === previewKey,
    post: postToPreview,
  });
  const [runtimeError, setRuntimeError] = useState<AppError | null>(null);
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      const reported = readPreviewMessage(event, iframeRef.current?.contentWindow, previewUrl);
      receiveActivity(reported);
      routePreviewMessage(
        reported,
        (error) => setRuntimeError((prev) => error ? mergeAppError(prev, error) : null),
        (element) => {
          // Rect is only bridge metadata; chat keeps the existing quoted-data shape.
          const key = addChatElement(selectedElementSchema.parse(element));
          if (!key) toast.error(`You can attach up to ${MAX_SELECTED_ELEMENTS} elements`);
          setPicked(key && element.sources ? { key, sources: element.sources } : null);
          setSelectChosen(false);
          onElementPicked();
        },
        () => setSelectChosen(false),
        (failed) => {
          // Only when asked: the app can't make the IDE reload it.
          if (!clearTimer.current) return;
          stopWaitingForClear();
          if (failed) toast.warning("Reloaded, but some saved data couldn't be cleared");
          else toast.success("Cleared saved data. HttpOnly cookies and the browser cache stay.");
          setRefreshKey((key) => key + 1);
        },
      );
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [previewUrl, onElementPicked, stopWaitingForClear, receiveActivity]);
  // An edit or a reload may have fixed it; the bridge reports it again if not.
  const [runtimeErrorScope, setRuntimeErrorScope] = useState({ files, previewUrl, refreshKey });
  if (
    runtimeErrorScope.files !== files ||
    runtimeErrorScope.previewUrl !== previewUrl ||
    runtimeErrorScope.refreshKey !== refreshKey
  ) {
    setRuntimeErrorScope({ files, previewUrl, refreshKey });
    setRuntimeError(null);
  }
  // A compile error is usually why the app also throws, so it goes first.
  const buildError = activeEngine === "sandbox" ? sandbox.appError : null;
  const appError = buildError ?? runtimeError;

  // A run's half-written files break the app, so its errors wait: when the run ends, however it
  // ends, the page loads once more against the finished files, and only what is reported then counts.
  // Set while rendering, so no error shows between the run's end and that reload.
  const runActive = Boolean(activeRun);
  const [seenRun, setSeenRun] = useState<{ run: NonNullable<typeof activeRun>; files: typeof files } | null>(null);
  const [pendingRunReload, setPendingRunReload] = useState(false);
  // The last files take longer than the errors may stay hidden; the reload still waits for them.
  const [reloadLate, setReloadLate] = useState(false);
  if (activeRun && (seenRun?.run !== activeRun || (!seenRun.files && files))) {
    // The files as the run found them.
    setSeenRun({ run: activeRun, files: seenRun?.files ?? files });
  }
  if (activeRun === null && seenRun) {
    setSeenRun(null);
    // Still booting: the startup refresh covers it.
    if (status === "running" && previewUrl && needsRunEndReload(seenRun.files !== files, seenRun.run.steps)) setPendingRunReload(true);
  }
  if (pendingRunReload && (runActive || status === "error")) setPendingRunReload(false);
  // Still loading counts as running, so a run's errors never flash.
  const settling = activeRun !== null || (pendingRunReload && !reloadLate);
  const { serviceFailed, recovering: recoveringEsbuild } = useEsbuildRecovery({
    sandboxId: activeEngine === "sandbox" && status === "running" ? sandbox.sandboxId : null,
    framework,
    error: appError,
    recover: sandbox.recoverDevServer,
  });
  const appErrorId = appError ? appErrorKey(appError) : null;
  const [dismissedErrorId, setDismissedErrorId] = useState<string | null>(null);
  const [fixAttempts, setFixAttempts] = useState<FixAttempts>({ errorId: null, count: 0 });
  const trackedAttempts = trackFixAttempts(fixAttempts, appErrorId);
  if (trackedAttempts !== fixAttempts) setFixAttempts(trackedAttempts);
  const attempts = trackedAttempts.errorId === appErrorId ? trackedAttempts.count : 0;
  const queueChatMessage = useQueueChatMessage();
  // Read when Fix is clicked, so the published fix doesn't change on every log line.
  const terminalOutputRef = useRef(terminalOutput);
  useEffect(() => {
    terminalOutputRef.current = terminalOutput;
  }, [terminalOutput]);
  const chatBlock = useChatSendBlock(projectId);
  const unqueueChatMessage = useUnqueueChatMessage();
  // The fix this preview queued, dropped if the preview closes before it is sent.
  const queuedFixRef = useRef<QueuedMessage | null>(null);
  useEffect(() => () => {
    if (queuedFixRef.current) unqueueChatMessage(queuedFixRef.current);
  }, [unqueueChatMessage]);
  const fixAppError = useCallback(() => {
    if (!appError || !appErrorId || serviceFailed) return;
    const message: QueuedMessage = {
      projectId,
      text: buildFixPrompt(appError, terminalOutputRef.current),
      // Only a fix that was actually sent counts towards "Still failing".
      onSent: () =>
        setFixAttempts((prev) =>
          prev.errorId === appErrorId
            ? { ...prev, count: prev.count + 1 }
            : { errorId: appErrorId, count: 1 },
        ),
    };
    queuedFixRef.current = message;
    queueChatMessage(message);
  }, [appError, appErrorId, projectId, queueChatMessage, setFixAttempts, serviceFailed]);
  // An error from the Console or Network tab, sent only on a click.
  const askAgent = useCallback((message: string) => {
    const queued: QueuedMessage = {
      projectId,
      text: buildFixPrompt({ kind: "runtime", message: message.slice(0, MAX_ERROR_TEXT) }, terminalOutputRef.current),
    };
    queuedFixRef.current = queued;
    queueChatMessage(queued);
  }, [projectId, queueChatMessage]);
  // The chat's run block says when a finished run left the preview broken.
  const canFix = appErrorId !== null && !serviceFailed && attempts < MAX_FIX_ATTEMPTS;
  usePublishPreviewErrors(
    // One: the banner and its fix carry only the error shown (build first).
    previewUrl && appError && !settling ? 1 : 0,
    canFix && !settling ? fixAppError : null,
  );
  // A failed npm install stops the boot, so its error shows over the start error.
  const appStartFailed = status === "error" && isAppStartFailure(errorKind, error);
  const shownError = bannerError(appError, {
    dismissedId: dismissedErrorId,
    previewReady: Boolean(previewUrl) || appStartFailed,
    settling,
  });

  const coverRunActive = activeEngine === "sandbox" && runActive;
  const hasAppError = appError !== null;
  const [transientCover, setTransientCover] = useState<TransientErrorCover>(null);
  const coverActivity = useRef({ activeRun, files });
  useLayoutEffect(() => {
    const activity = coverActivity.current.activeRun !== activeRun || coverActivity.current.files !== files;
    coverActivity.current = { activeRun, files };
    const now = Date.now();
    setTransientCover((previous) => transientErrorCover(previous, coverRunActive, hasAppError, activity, now));
  }, [activeRun, files, coverRunActive, hasAppError]);
  useEffect(() => {
    if (!transientCover?.covered) return;
    const timer = setTimeout(() => {
      const now = Date.now();
      setTransientCover((previous) => transientErrorCover(previous, coverRunActive, false, false, now));
    }, Math.max(0, transientCover.lastActivityAt + TRANSIENT_ERROR_IDLE_MS - Date.now()));
    return () => clearTimeout(timer);
  }, [transientCover, coverRunActive]);
  const coveringTransientError = Boolean(
    status !== "error" && coverRunActive && transientCover?.covered,
  );
  // An error the run left is fixed without a click once it is over (#491).
  const [autoFixedIds, setAutoFixedIds] = useState<string[]>([]);
  // A fix is pending or its run is working: "Fixing" covers the broken app (#305).
  const [autoFixing, setAutoFixing] = useState(false);
  const [autoFixer] = useState(() =>
    createAutoFixer({
      delayMs: AUTO_FIX_DELAY_MS,
      windowMs: AUTO_FIX_WINDOW_MS,
      max: MAX_FIX_ATTEMPTS,
      onFixingChange: setAutoFixing,
    }),
  );
  useEffect(() => () => autoFixer.dispose(), [autoFixer]);
  // Before paint, so the error a run left never flashes before "Fixing" covers it.
  useLayoutEffect(() => {
    autoFixer.update({
      // Before that reload it may be the half-written page's, and a fix costs the user credits.
      errorId: shownError && canFix && !pendingRunReload ? appErrorId : null,
      // A loading run counts as none, so a page load doesn't look like a run ending.
      runActive,
      chatBusy: chatBlock !== null,
      files,
      fix: (errorId) => {
        setAutoFixedIds((ids) => [...ids, errorId]);
        fixAppError();
      },
    });
  }, [autoFixer, shownError, canFix, pendingRunReload, appErrorId, runActive, chatBlock, files, fixAppError]);

  const errorBanner =
    shownError && serviceFailed ? (
      <div role="status" className="absolute inset-x-3 bottom-3 z-40 rounded-xl border bg-card/95 p-3 text-xs shadow-lg">
        {recoveringEsbuild ? "Recovering preview…" : "Preview unavailable. Automatic recovery is temporarily paused. Check the logs for details."}
      </div>
    ) : shownError && appErrorId && !autoFixing && !coveringTransientError ? (
      <PreviewErrorBanner
        error={shownError}
        attempts={attempts}
        autoFixed={autoFixedIds.includes(appErrorId)}
        chatBlock={chatBlock}
        onFix={fixAppError}
        onShowLogs={() => {
          setPaneTab("logs");
          setTerminalChoice("open");
        }}
        onDismiss={() => setDismissedErrorId(appErrorId)}
      />
    ) : null;

  // A boot that started mid-build can fail on files the agent hadn't written
  // yet; boot once more against the finished build. Likewise after a run that
  // may have fixed a failed install: the stopped sandbox can't take the edit.
  const wasFirstBuild = useRef(firstBuild);
  const wasRunActive = useRef(runActive);
  useEffect(() => {
    const firstBuildEnded = wasFirstBuild.current && !firstBuild;
    const fixRunEnded = wasRunActive.current && !runActive && appStartFailed && buildError;
    if (status === "error" && (firstBuildEnded || fixRunEnded)) restart();
    // Reload once against the finished files: HMR may have missed a write (#561), and a
    // runtime error may be from mid-build HMR (#486), reported again if real, before the auto-fix.
    // Still booting: the startup refresh covers it.
    else if (firstBuildEnded && status === "running" && previewUrl) setPendingRunReload(true);
    wasFirstBuild.current = firstBuild;
    wasRunActive.current = runActive;
  }, [firstBuild, runActive, appStartFailed, buildError, previewUrl, status, restart]);

  useEffect(() => {
    if (!pendingRunReload || runActive || status === "error") return;
    // A run can finish before the last 300ms sync or its reinstall. Never navigate
    // into the stopped dev server; a failed restart now surfaces an engine error.
    if (status !== "running" || !previewUrl || (activeEngine === "sandbox" && sandbox.syncedFiles !== files)) return;
    const armedKey = refreshKeyRef.current;
    const timer = setTimeout(() => {
      setRefreshKey((key) => key === armedKey ? key + 1 : key);
      setPendingRunReload(false);
    }, 1000);
    return () => clearTimeout(timer);
  }, [pendingRunReload, runActive, status, previewUrl, activeEngine, sandbox.syncedFiles, files]);
  // Files that never arrive must not hide the app's errors for good.
  useEffect(() => {
    if (!pendingRunReload) return;
    const timer = setTimeout(() => setReloadLate(true), RUN_END_RELOAD_LIMIT_MS);
    return () => {
      clearTimeout(timer);
      setReloadLate(false);
    };
  }, [pendingRunReload]);

  // A frame that loads again may be showing the provider's own page for a sandbox that is gone.
  const loadedUrlRef = useRef<typeof previewUrl>(null);
  const { checkRunning } = sandbox;
  const handlePreviewLoad = useCallback(() => {
    setLoadedPreview(previewKey);
    sendSelectMode();
    if (loadedUrlRef.current === previewUrl) void checkRunning();
    loadedUrlRef.current = previewUrl;
  }, [previewKey, sendSelectMode, previewUrl, checkRunning]);

  // A hook error right after a late dependency made Vite re-optimize (#486) is two
  // React copies in a stale page; a reload heals it. Vite's own reload gets a moment
  // first, any other reload counts as this one, and a bug that survives falls to the auto-fix.
  const lastReloadAt = useRef(0);
  const hookReloads = useRef(0);
  useEffect(() => {
    lastReloadAt.current = Date.now();
  }, [refreshKey]);
  useEffect(() => {
    if (runActive) hookReloads.current = 0;
  }, [runActive]);
  useEffect(() => {
    hookReloads.current = 0;
  }, [previewUrl]);
  const hookError = isHookError(runtimeError);
  useEffect(() => {
    if (!hookError || pendingRunReload) return;
    const delay = hookReloadDelay(hookReloads.current, lastReloadAt.current, Date.now());
    if (delay === null) return;
    const timer = setTimeout(() => {
      hookReloads.current += 1;
      setRefreshKey((key) => key + 1);
    }, delay);
    return () => clearTimeout(timer);
  }, [hookError, pendingRunReload]);

  // WebContainer needs the COOP/COEP headers
  // next.config.ts sets for `?engine=webcontainer`, so switching is a full page
  // load; doing it automatically on a sandbox error turned config errors into a
  // silent reload with no explanation.
  const switchEngine = useCallback((newEngine: PreviewEngine) => {
    if (sandboxOnly && newEngine === "webcontainer") return;
    if (newEngine === requestedEngine) return;
    window.location.href = previewEngineUrl(pathname, searchParams.toString(), newEngine);
  }, [requestedEngine, sandboxOnly, pathname, searchParams]);
  // A Next or Start project opened with the browser-engine URL must drop its COEP
  // headers before the E2B iframe can load; a client-side replace keeps them.
  useEffect(() => {
    if (!needsSandboxReload) return;
    if (requestedEngine === "sandbox") window.location.reload();
    else window.location.replace(previewEngineUrl(pathname, searchParams.toString(), "sandbox"));
  }, [needsSandboxReload, requestedEngine, pathname, searchParams]);

  const isLoading = status === "booting" || status === "installing";
  // The build card covers the preview until the pre-warmed sandbox is running
  // and the agent has replaced the starter's empty page; then the app shows and
  // fills in through HMR under a slim bar (#337). Once
  // the half-written app breaks, the card covers it again until the run ends,
  // so its errors neither show nor flicker as files land (#486). A failed boot
  // shows its error under the bar instead of hiding behind the card.
  const firstBuildRun = firstBuild && activeRun ? activeRun : null;
  const starterPage = useMemo(() => hasStarterPage(files ?? []), [files]);
  const [brokenDuringBuild, setBrokenDuringBuild] = useState(false);
  if (brokenDuringBuild && !firstBuildRun) setBrokenDuringBuild(false);
  if (!brokenDuringBuild && firstBuildRun && appError) setBrokenDuringBuild(true);
  // Null while there is none, which is always so with sketches switched off (#347).
  const sketch = useSketch(projectId, firstBuildRun !== null && !coveringTransientError && !brokenDuringBuild);
  const buildingRun = coveringTransientError ? activeRun : firstBuildRun;
  const building =
    buildingRun &&
    status !== "error" &&
    !ended &&
    (coveringTransientError || status !== "running" || !previewUrl || starterPage || brokenDuringBuild) ? (
      <>
        <PreviewBuilding projectId={projectId} steps={buildingRun.steps} />
        {sketch && <SketchCover content={sketch} step={liveStepLabel(buildingRun.steps)} />}
      </>
    ) : null;
  // The preview waits for the agent's first files; the user sees a build, not an idle app.
  const shownStatus = building && status === "idle" ? "building" : status;
  const stillBuilding =
    firstBuildRun && !building && !autoFixing ? liveStepLabel(firstBuildRun.steps) : null;
  // Over the build card too: a fix run on a first build still pending (#501).
  // The app stays mounted underneath, so its bridge still reports errors.
  const cover = autoFixing && !ended ? <PreviewBuilding projectId={projectId} steps={activeRun?.steps ?? []} fixing />
    // The app the run broke stays out of sight until it has loaded again.
    : building ?? (pendingRunReload && hasAppError && !ended ? <PreviewBuilding projectId={projectId} steps={[]} /> : null);
  // Config, limit and account failures already say what to do under their own titles.
  const failure =
    error && !refused && (errorKind ?? "transient") === "transient"
      ? startFailure({ error, phase: activeEngine === "sandbox" ? bootPhase : null, log: terminalOutput })
      : null;
  const content = (
    <div className="flex size-full flex-col">
      <div className="min-h-0 flex-1">
        <PreviewContent
          projectId={projectId}
          onPreviewLoad={handlePreviewLoad}
          iframeRef={iframeRef}
          errorBanner={errorBanner}
          error={error}
          ended={ended ? (sandbox.endedByTime ? "time" : "other") : null}
          isLoading={isLoading}
          template={template}
          lastPicture={lastPicture}
          bootPhase={bootPhase}
          bootHistory={sandbox.bootHistory}
          terminalOutput={terminalOutput}
          activeEngine={activeEngine}
          previewUrl={previewUrl}
          refreshKey={refreshKey}
          device={device}
          zoom={zoom}
          restart={restart}
          errorKind={errorKind}
          onOpenSetup={() => setSetupOpen(true)}
          onUseWebContainer={() => switchEngine("webcontainer")}
          canUseWebContainer={!sandboxOnly && !refused}
          agentWorking={Boolean(activeRun) && !stillBuilding}
          building={cover}
          failure={failure}
          notes={notesOpen && previewUrl && !cover ? (
            <PreviewNotes
              key={previewKey}
              frameRef={iframeRef}
              previewUrl={previewUrl}
              onClose={(added) => {
                setNotesOpen(false);
                if (added > 0) onElementPicked();
              }}
            />
          ) : null}
        />
      </div>
      {/* Below the app, not over it: nothing is hidden, and the app stays where it is when the bar goes. */}
      {stillBuilding && (
        <div
          role="status"
          aria-label="Still building"
          className="flex h-8 shrink-0 items-center gap-2 border-t border-brand/30 bg-card px-3 text-xs motion-safe:animate-in fade-in-0 duration-200"
        >
          <CodenayaLogo size={14} blinking={true} decorative />
          <span className="shrink-0 font-medium text-foreground">Still building</span>
          <span aria-hidden="true" className="text-muted-foreground">·</span>
          <Shimmer as="span" className="min-w-0 truncate">
            {stillBuilding}
          </Shimmer>
        </div>
      )}
    </div>
  );

  // Ticks the dashboard's "Open the preview" step.
  useEffect(() => {
    if (previewUrl) markPreviewOpened();
  }, [previewUrl]);

  // Activation event (#339): once per project per page view.
  const recordFirstPreviewShown = useRecordFirstPreviewShown();
  const recordedPreviewFor = useRef<Id<"projects"> | null>(null);
  const previewShown = isPreviewOnScreen({
    visible,
    building: Boolean(building),
    status,
    error,
    loaded: loadedPreview === previewKey,
  });
  useEffect(() => {
    if (!previewShown || recordedPreviewFor.current === projectId) return;
    recordedPreviewFor.current = projectId;
    recordFirstPreviewShown({ projectId }).catch((error) => {
      console.warn("[preview] failed to record first preview", error);
    });
  }, [previewShown, projectId, recordFirstPreviewShown]);

  // Automatically refresh the iframe shortly after the dev server announces it's running.
  // The first request to Vite often serves the index.html and CSS instantly but hangs 
  // compiling the JS bundle. An auto-refresh ensures the JS hydration catches up seamlessly.
  // Server frameworks hydrate themselves; remounting can cancel a navigation or Server Action.
  // Skipped if another reload, e.g. a first build ending (#561), beat it: one reload, not two.
  const pendingRunReloadRef = useRef(pendingRunReload);
  useEffect(() => {
    refreshKeyRef.current = refreshKey;
    pendingRunReloadRef.current = pendingRunReload;
  }, [refreshKey, pendingRunReload]);
  useEffect(() => {
    if (!sandboxOnly && status === "running" && previewUrl) {
      const armedKey = refreshKeyRef.current;
      const timer = setTimeout(() => {
        if (pendingRunReloadRef.current) return;
        setRefreshKey((k) => (k === armedKey ? k + 1 : k));
      }, 2500);
      return () => clearTimeout(timer);
    }
  }, [sandboxOnly, status, previewUrl]);

  return (
    <div className="h-full flex flex-col bg-background">
      {setupOpen && <ProjectSetupDialog projectId={projectId} files={files} open onOpenChange={setSetupOpen} />}
      {pinsOpen && <PinnedPagesDialog projectId={projectId} onClose={() => setPinsOpen(false)} />}
      {/* Secrets are withheld from WebContainer because it boots in this page, so
          anything mounted there is readable by the end user. Saying so explicitly
          beats letting the generated app fail with a confusing runtime error the
          user cannot trace back to a preview-engine choice. */}
      {activeEngine === "webcontainer" && (withheldSecretCount ?? 0) > 0 && (
        <div
          role="status"
          className="shrink-0 flex items-start gap-2.5 px-4 py-3 border-b bg-warning-surface text-xs"
        >
          <LockIcon
            aria-hidden="true"
            className="size-3.5 mt-0.5 shrink-0 text-warning"
          />
          <div className="min-w-0 flex-1">
            <p className="font-medium text-foreground">
              {withheldSecretCount} secret{withheldSecretCount === 1 ? "" : "s"} not
              available in this preview
            </p>
            <p className="text-muted-foreground mt-0.5 leading-relaxed">
              This preview runs in your browser, so secret values are withheld —
              anything sent here would be readable by anyone who opens the page.
              Switch to Cloud Sandbox to run with full credentials.
            </p>
          </div>
          <Button
            size="sm"
            variant="outline"
            className="h-7 shrink-0 text-xs"
            onClick={() => switchEngine("sandbox")}
          >
            Use Cloud Sandbox
          </Button>
        </div>
      )}
      <div className="flex h-12 shrink-0 items-center gap-px border-b px-0.5 md:h-[42px] md:px-2">
        <ButtonGroup aria-label="Refresh preview" className="items-center">
          <Button
            size="icon"
            variant="ghost"
            className={PREVIEW_BAR_ICON}
            disabled={isLoading || !previewUrl}
            onClick={() => setRefreshKey(k => k + 1)}
            title="Refresh page"
            aria-label="Refresh page"
          >
            <RotateCwIcon />
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                size="icon"
                variant="ghost"
                className="h-8 w-5 rounded-sm text-muted-foreground max-md:h-11 max-md:w-7"
                title="Refresh options"
                aria-label="Refresh options"
              >
                <ChevronDownIcon className="size-3.5" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start">
              <DropdownMenuGroup>
                <DropdownMenuItem
                  disabled={isLoading}
                  onSelect={restart}
                  title={`Restart ${activeEngine}`}
                  aria-label={`Restart ${activeEngine}`}
                >
                  <RefreshCwIcon />
                  Restart {activeEngine}
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => setSetupOpen(true)}>
                  <WrenchIcon />
                  Install and start commands
                </DropdownMenuItem>
                <DropdownMenuItem
                  disabled={status !== "running" || !previewUrl}
                  onSelect={clearDataAndReload}
                  title="Clears the app's local storage, databases, caches and the cookies this page can read, then reloads. HttpOnly cookies stay."
                >
                  <EraserIcon />
                  Clear saved data and reload
                </DropdownMenuItem>
              </DropdownMenuGroup>
              <DropdownMenuSeparator />
              <DropdownMenuLabel>Preview engine</DropdownMenuLabel>
              <DropdownMenuRadioGroup value={activeEngine} aria-label="Preview engine">
                <DropdownMenuRadioItem
                  value="sandbox"
                  onSelect={() => switchEngine("sandbox")}
                  title="Use high-fidelity E2B Sandbox"
                >
                  <ServerIcon />
                  Cloud sandbox
                </DropdownMenuRadioItem>
                <DropdownMenuRadioItem
                  value="webcontainer"
                  onSelect={() => switchEngine("webcontainer")}
                  title="Use in-browser WebContainers"
                  disabled={sandboxOnly}
                >
                  <BoxIcon />
                  In-browser (WebContainer)
                </DropdownMenuRadioItem>
              </DropdownMenuRadioGroup>
              {/* A phone's bar has no room for these. */}
              {isMobile && (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem disabled={status !== "running"} onSelect={toggleNotes}>
                    <PencilIcon />
                    Add notes
                  </DropdownMenuItem>
                  {showPinnedPages() && (
                    <DropdownMenuItem onSelect={() => setPinsOpen(true)}>
                      <PinIcon />
                      Pinned pages
                    </DropdownMenuItem>
                  )}
                  <DropdownMenuItem onSelect={toggleTerminal}>
                    <TerminalSquareIcon />
                    {showTerminal ? "Hide logs" : "Show logs"}
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={onOpenEnvVars}>
                    <KeyRoundIcon />
                    Environment variables
                  </DropdownMenuItem>
                </>
              )}
              {previewUrl && (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuLabel>Zoom</DropdownMenuLabel>
                  <PreviewZoomItems zoom={zoom} onChange={setZoom} />
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        </ButtonGroup>
        <PreviewSelectToggle
          active={selecting}
          disabled={status !== "running"}
          onActiveChange={setSelectChosen}
        />
        {!isMobile && (
          <Button
            size="icon"
            variant="ghost"
            className={cn(PREVIEW_BAR_ICON, notesOpen && "bg-accent text-foreground dark:bg-accent")}
            disabled={status !== "running"}
            title={status === "running" ? "Draw on the app and add notes" : "Available once the preview is running"}
            aria-label="Add notes"
            aria-pressed={notesOpen}
            onClick={toggleNotes}
          >
            <PencilIcon className="size-4" />
          </Button>
        )}
        {!isMobile && showPinnedPages() && (
          <Button
            size="icon"
            variant="ghost"
            className={PREVIEW_BAR_ICON}
            title="Pin pages that should stay as they are"
            aria-label="Pinned pages"
            onClick={() => setPinsOpen(true)}
          >
            <PinIcon className="size-4" />
          </Button>
        )}
        {/* A phone-width panel is already a phone-sized frame. */}
        <div className="ml-3.5 hidden items-center gap-px @lg/ide:flex max-md:hidden">
          <PreviewDeviceToggle device={device} onChange={setDevice} />
        </div>

        <PreviewAddress
          url={addressUrl}
          running={Boolean(previewUrl)}
          loadingLabel={isLoading ? (status === "booting" ? `Starting ${activeEngine}...` : "Installing...") : null}
          waitingLabel={ended ? "Preview ended" : !error ? (building ? WAITING_FOR_BUILD : "Ready to preview") : null}
        />

        {!isMobile && (
          <div className="ml-3.5 flex items-center gap-px">
            <OpenOnPhonePopover
              previewUrl={previewUrl ? addressUrl : null}
              expoUrl={expoGoUrl(framework, previewUrl)}
              status={status}
              activeEngine={activeEngine}
            />
            <Button
              size="icon"
              variant="ghost"
              className={PREVIEW_BAR_ICON}
              title={showTerminal ? "Hide logs" : "Show logs"}
              aria-label="Toggle terminal"
              aria-pressed={showTerminal}
              onClick={toggleTerminal}
            >
              <TerminalSquareIcon className="size-4" />
            </Button>
            <Button
              size="icon"
              variant="ghost"
              className={PREVIEW_BAR_ICON}
              title="Environment variables"
              aria-label="Environment variables"
              onClick={onOpenEnvVars}
            >
              <KeyRoundIcon className="size-4" />
            </Button>
          </div>
        )}
      </div>

      <div className="flex-1 min-h-0 flex flex-col">
        <div className="flex-1 min-h-0 relative">
          {picked && (
            <ElementOrigin projectId={projectId} picked={picked} onOpenFile={onOpenFile} onShowChat={onShowChat} onClose={() => setPicked(null)} />
          )}
          {/* Resize the logs pane without moving or remounting the preview. */}
          <Panes
            vertical
            defaultSizes={[300, 150]}
          >
            <Allotment.Pane minSize={100}>
              {content}
            </Allotment.Pane>

            <Allotment.Pane minSize={100} maxSize={500} preferredSize={200} visible={showTerminal}>
              {showTerminal && (
                <PreviewPane
                  status={shownStatus}
                  tab={paneTab}
                  onTabChange={setPaneTab}
                  onHide={toggleTerminal}
                  logs={logsAfterClear(terminalOutput, clearedLogs)}
                  onClearLogs={() => setClearedLogs(terminalOutput)}
                  activity={activity}
                  onClearActivity={clearActivity}
                  silent={silent}
                  canRestart={activeEngine === "sandbox"}
                  appOrigin={previewTargetOrigin(previewUrl)}
                  // Still loading counts as working, as for the banner's fix.
                  onAsk={!settling && chatBlock === null ? askAgent : null}
                />
              )}
            </Allotment.Pane>
          </Panes>
        </div>
        {!showTerminal && (
          <PreviewTerminalStrip
            status={shownStatus}
            output={terminalOutput}
            placeholder={isLoading ? "Starting..." : "No output yet"}
            onExpand={toggleTerminal}
          />
        )}
      </div>
    </div>
  );
};

const ERROR_TITLES: Record<SandboxErrorKind, string> = {
  config: "Cloud sandbox isn't available",
  rate_limit: "Cloud sandbox limit reached",
  account: "Your sandbox account couldn't start this preview",
  transient: "Preview failed to start",
};

const PreviewContent = ({
  projectId,
  onPreviewLoad,
  iframeRef,
  errorBanner,
  error,
  ended,
  isLoading,
  template,
  lastPicture,
  bootPhase,
  bootHistory,
  terminalOutput,
  activeEngine,
  previewUrl,
  refreshKey,
  device,
  zoom,
  restart,
  errorKind,
  onOpenSetup,
  onUseWebContainer,
  canUseWebContainer,
  agentWorking,
  building,
  failure,
  notes,
}: {
  projectId: string;
  onPreviewLoad: () => void;
  iframeRef: RefObject<HTMLIFrameElement | null>;
  /** The app's build or runtime error, over the running preview. */
  errorBanner: ReactNode;
  error: string | null | undefined;
  /** Why the preview that ran here is gone: its time limit, or anything else. */
  ended: "time" | "other" | null;
  isLoading: boolean;
  /** The starter template this project still is, file for file. */
  template: string | undefined;
  /** The picture the agent's last check took of the app. */
  lastPicture: string | undefined;
  bootPhase: BootPhase | null;
  bootHistory: BootHistory;
  terminalOutput: string;
  activeEngine: PreviewEngine;
  previewUrl: string | null | undefined;
  refreshKey: number;
  device: PreviewDevice;
  zoom: PreviewZoom;
  restart: () => void;
  errorKind: SandboxErrorKind | null;
  onOpenSetup: () => void;
  onUseWebContainer: () => void;
  canUseWebContainer: boolean;
  /** Any message is processing: planning, chatting or writing code. */
  agentWorking?: boolean;
  /** The first-build or fixing placeholder, shown over the engine. */
  building: ReactNode;
  /** `error` in plain words; null when its own title already says what to do. */
  failure: ReturnType<typeof startFailure> | null;
  /** Laid over the running app while the user adds notes to it. */
  notes: ReactNode;
}) => (
  <div className="size-full overflow-hidden relative isolate">
    {/* Laid over the engine so a pre-warmed preview loads underneath it. */}
    {building && <div className="absolute inset-0 z-10">{building}</div>}

    {/* Hidden under the first build: PreviewBuilding and the bar already say the same. */}
    {agentWorking && !building && (
      <div role="status" className="pointer-events-none absolute top-3 right-3 z-40 flex items-center gap-2 px-2.5 py-1.5 rounded-full bg-card/95 backdrop-blur-md border border-brand/30 shadow-lg text-xs font-medium text-foreground motion-safe:animate-in fade-in-0 duration-200">
        <span className="relative flex size-2">
          <span className="motion-safe:animate-ping absolute inline-flex h-full w-full rounded-full bg-brand opacity-75" />
          <span className="relative inline-flex rounded-full size-2 bg-brand" />
        </span>
        <CodenayaLogo size={16} blinking={true} decorative />
        <span className="text-[11px] text-muted-foreground font-mono">Agent working</span>
      </div>
    )}

    {error && (
      // Scrolls, and leaves room for the fix banner, so opened details stay reachable.
      <div className={cn("size-full flex overflow-y-auto text-muted-foreground bg-background p-4", errorBanner && "pb-40")}>
        <div className="m-auto flex w-full max-w-md flex-col items-center gap-2 text-center">
          <AlertTriangleIcon className="size-6" />
          {/* Only these two are announced; opening the details must not re-read the card. */}
          <div role="alert" className="flex flex-col items-center gap-2">
            <p className="text-sm font-medium text-foreground">
              {failure?.title ?? ERROR_TITLES[errorKind ?? "transient"]}
            </p>
            <p className="text-xs leading-relaxed">{failure?.hint ?? error}</p>
          </div>
          <div className="flex flex-wrap justify-center gap-2 mt-1">
            <Button size="sm" variant="outline" onClick={restart}>
              <RefreshCwIcon className="size-4" />
              Retry
            </Button>
            {failure && activeEngine === "sandbox" && (
              <Button size="sm" variant="outline" onClick={onOpenSetup}>
                <WrenchIcon className="size-4" />
                Install and start commands
              </Button>
            )}
            {/* The in-browser engine would fail the same way. */}
            {canUseWebContainer && activeEngine === "sandbox" && error !== NOTHING_TO_PREVIEW && (
              <Button size="sm" onClick={onUseWebContainer}>
                <BoxIcon className="size-4" />
                Use in-browser preview
              </Button>
            )}
          </div>
          {failure?.details && (
            <details className="w-full text-xs">
              <summary className="cursor-pointer rounded-md py-1 outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50">
                Show details
              </summary>
              <pre className="mt-1 max-h-48 overflow-auto whitespace-pre-wrap break-words rounded-lg border border-border/50 bg-muted/30 p-2 text-left font-mono text-[11px]">
                {failure.details}
              </pre>
            </details>
          )}
        </div>
      </div>
    )}

    {ended && (
      <div className="size-full flex items-center justify-center text-muted-foreground bg-background p-4">
        <div role="alert" className="flex flex-col items-center gap-2 max-w-md mx-auto text-center">
          <PowerOffIcon aria-hidden="true" className="size-6" />
          <p className="text-sm font-medium text-foreground">Preview ended</p>
          <p className="text-xs leading-relaxed">
            {ended === "time" ? "Previews stop after an hour." : "This preview is no longer running."} Your files are saved.
          </p>
          <Button size="sm" className="mt-1" onClick={restart}>
            <RefreshCwIcon className="size-4" />
            Restart preview
          </Button>
        </div>
      </div>
    )}

    {isLoading && !error && (
      <PreviewBootSteps
        key={activeEngine}
        projectId={projectId}
        phase={bootPhase}
        history={activeEngine === "sandbox" ? bootHistory : undefined}
        log={terminalOutput}
        firstStepLabel={activeEngine === "webcontainer" ? "Start WebContainer" : undefined}
        template={template}
        cover={lastPicture}
      />
    )}

    {previewUrl && (
      <PreviewFrame deviceWidth={PREVIEW_DEVICE_WIDTHS[device]} zoom={zoom}>
        {(style) => (
          <iframe
            ref={iframeRef}
            key={refreshKey}
            src={previewUrl}
            className="h-full w-full max-w-full border-0 bg-background data-[framed=true]:border-x data-[framed=true]:border-border/50"
            style={style}
            data-framed={device !== "desktop"}
            title="Preview"
            // Covered: out of reach of keyboard and screen readers, but still
            // mounted so its bridge reports errors.
            inert={Boolean(building)}
            onLoad={onPreviewLoad}
            sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-modals allow-downloads"
            allow="cross-origin-isolated"
          />
        )}
      </PreviewFrame>
    )}

    {notes}

    {errorBanner}
  </div>
);

