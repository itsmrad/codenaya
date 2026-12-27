import ky from "ky";
import dynamic from "next/dynamic";
import Link from "next/link";
import { toast } from "sonner";
import { useEffect, useMemo, useRef, useState } from "react";
import { ClockArrowUpIcon, HistoryIcon, PlusIcon } from "lucide-react";
import type { FileUIPart } from "ai";

import type { PromptInputMessage } from "@/components/ai-elements/prompt-input";
import { CodenayaLogo } from "@/components/codenaya-logo";
import { Button } from "@/components/ui/button";
import { useCommandPalette, useProjectCommands } from "@/lib/command-palette";
import { cn } from "@/lib/utils";
import { useProjectIntegrations } from "@/features/integrations/components/project-integrations-context";
import { detectCredential } from "@/features/integrations/credential-guard";
import { findPastedSecret } from "@/features/integrations/pasted-secret";
import { useEditorStore } from "@/features/editor/store/use-editor-store";
import { useFiles } from "@/features/projects/hooks/use-files";
import { MakeItMineCard } from "@/features/templates/components/make-it-mine-card";
import { BRAND_FILE } from "@/features/templates/make-it-mine";
import { useProject } from "@/features/projects/hooks/use-projects";
import { isImporting } from "@/features/projects/utils/import-going";
import { splitSlashSkills } from "@/features/skills/parse-slash";

import {
  type ChatMessage,
  useActiveRun,
  useMessages,
  useRunState,
} from "../hooks/use-conversations";
import { closeHelper, useOpenHelper } from "../hooks/use-open-helper";
import { useQuietChat } from "../hooks/use-quiet-chat";
import { useOpenChat } from "../hooks/use-open-chat";
import { useResend } from "../hooks/use-resend";
import { useDelivery, useQueuedMessages } from "../hooks/use-message-queue";
import { contextText } from "../attached-documents";
import type { Delivery } from "../message-queue";
import { useChatGoal } from "../hooks/use-chat-goal";
import { goalShown, type GoalLimits } from "../goal";

import { Id } from "../../../../convex/_generated/dataModel";
import { DEFAULT_CONVERSATION_TITLE } from "../constants";
import { type SendResult, sendQueuedMessage, useChatStore } from "../store/use-chat-store";
import {
  appendChatDraftText,
  chatDraftEpoch,
  chatDraftKey,
  isChatComposerShowing,
  readChatDraft,
  restoreChatDraft,
  updateChatDraft,
  useUnconfirmed,
} from "../store/chat-drafts";
import { forgetDraftImages, leavingDraftImages } from "../store/draft-images";
import { useAgentModel } from "../hooks/use-agent-model";
import { useSwarmEnabled } from "../hooks/use-agent-tasks";
import { ChatComposer } from "./chat-composer";
import { GoalRow } from "./chat-goal";
import { ChatNotices } from "./chat-notices";
import { ChatTranscript, type PendingMessage } from "./chat-transcript";
import { ChatViewButtons } from "./chat-view-buttons";
import { BotChatNote, RunRow, SendFailureRow } from "./composer-tray";
import { HelperWindows, useHelperFocus } from "./helper-window";
import { MessageQueueList } from "./message-queue-list";
import type { ComposerMode } from "./plan-mode-toggle";
import type { MessageMode } from "../plan-mode";
import type { AgentModelChoice } from "../agent-models";
import {
  CREDENTIAL_FAILURE,
  OFFLINE_FAILURE,
  SEND_TIMEOUT_MS,
  UNKNOWN_OUTCOME,
  type SendFailure,
  sendFailure,
} from "../send-failure";
import { buildPathIndex } from "../agent-steps";
import { ChatEmptyState } from "./chat-empty-state";
import { chatStarters } from "../chat-starters";
import { type CancelSource, cancelRun, ESC_CONFIRM_MS, escapeToStop, pressToStop, stopAndUndoRun } from "../run-cancel";
import { useImageSupport } from "../hooks/use-image-support";
import { type Checkpoint, undoAction, useRestoreCheckpoint, useCheckpoints } from "../hooks/use-checkpoints";
import { useUploadChatImages } from "../hooks/use-chat-images";
import { type Rerun, RERUN_REFUSALS, rerunOf } from "../rerun";
import { CONTINUE_MESSAGE } from "../run-progress";
import type { SelectedElement } from "../selected-elements";

// Each its own chunk, for the first load budget.
const PastConversationsDialog = dynamic(
  () => import("./past-conversations-dialog").then((mod) => mod.PastConversationsDialog),
  { ssr: false },
);
const GithubIssuesDialog = dynamic(
  () => import("@/features/projects/components/github-issues-dialog").then((mod) => mod.GithubIssuesDialog),
  { ssr: false },
);
const CheckpointHistoryDialog = dynamic(
  () => import("./checkpoint-dialogs").then((mod) => mod.CheckpointHistoryDialog),
  { ssr: false },
);
const RestoreCheckpointDialog = dynamic(
  () => import("./checkpoint-dialogs").then((mod) => mod.RestoreCheckpointDialog),
  { ssr: false },
);
const RerunDialog = dynamic(() => import("./rerun-dialog").then((mod) => mod.RerunDialog), { ssr: false });
const LeadChatDialog = dynamic(() => import("./lead-chat").then((mod) => mod.LeadChatDialog), { ssr: false });
const LeadChatList = dynamic(() => import("./lead-chat").then((mod) => mod.LeadChatList), { ssr: false });
const LeadLink = dynamic(() => import("./lead-chat").then((mod) => mod.LeadLink), { ssr: false });
const GoalDialog = dynamic(() => import("./goal-dialog").then((mod) => mod.GoalDialog), { ssr: false });

// One "Press Esc again" hint at a time.
const ESC_TOAST_ID = "esc-to-stop";

interface ConversationSidebarProps {
  projectId: Id<"projects">;
  actionsInSheet?: boolean;
};

/**
 * Loads the run's live steps along with the messages, and renders nothing, so
 * steps recorded before the page opened don't animate in as new ones. Apart
 * from the chat panel, so a step doesn't re-render every message.
 */
const LiveStepsPreload = ({ projectId }: { projectId: Id<"projects"> }) => {
  useActiveRun(projectId);
  return null;
};

export const ConversationSidebar = ({
  projectId,
  actionsInSheet = false,
}: ConversationSidebarProps) => {
  const { openIntegrations } = useProjectIntegrations();
  const [agentModel, setAgentModel] = useAgentModel();
  const uploadImages = useUploadChatImages(projectId);
  const chosenMode = useChatStore((state) => state.chosenModes[projectId]) ?? "build";
  const chooseMode = useChatStore((state) => state.chooseMode);
  const setMode = (mode: ComposerMode) => chooseMode(projectId, mode);
  const swarmEnabled = useSwarmEnabled();
  const { acceptsImages, visionSwitch } = useImageSupport(agentModel);
  const {
    conversations,
    ownConversationId,
    activeConversationId,
    activeConversation,
    botChat,
    leaveBotChat,
    selectConversation,
    creating,
    openingConversation,
    showingPendingNew,
    handleCreateConversation,
  } = useOpenChat(projectId);
  const isLead = Boolean(activeConversation?.lead);
  // Swarm switched off mid-draft falls back to Build. A lead chat only plans.
  const mode = isLead ? "plan" : chosenMode === "swarm" && !swarmEnabled ? "build" : chosenMode;
  const [
    pastConversationsOpen,
    setPastConversationsOpen
  ] = useState(false);

  const [tasksOpen, setTasksOpen] = useState(false);
  const [leadOpen, setLeadOpen] = useState(false);
  const [checkpointHistoryOpen, setCheckpointHistoryOpen] = useState(false);
  const [restoreTarget, setRestoreTarget] = useState<Checkpoint | null>(null);
  const checkpoints = useCheckpoints(projectId);
  const restoreCheckpoint = useRestoreCheckpoint();
  const [stoppingAndUndoing, setStoppingAndUndoing] = useState(false);
  const stopUndoPending = useRef(false);
  const sending = useRef(false);
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  const checkpointByMessage = useMemo(
    () => new Map(checkpoints?.map((checkpoint) => [checkpoint.messageId, checkpoint])),
    [checkpoints],
  );

  // The request opened to run again.
  const [rerunId, setRerunId] = useState<Id<"messages"> | null>(null);

  // The draft's text is the composer's alone: reading it here would re-render every message per keystroke.
  const draftKey = chatDraftKey(projectId, showingPendingNew ? null : activeConversationId);
  const queue = useQueuedMessages(activeConversationId);
  const goal = useChatGoal(activeConversationId);
  const [goalOpen, setGoalOpen] = useState(false);
  const [dismissedGoal, setDismissedGoal] = useState<Id<"chatGoals"> | null>(null);
  const runState = useRunState(projectId);
  const projectRunning = runState?.isRunning ?? false;
  const unconfirmed = useUnconfirmed(draftKey);
  const allMessages = useMessages(activeConversationId);
  // Those sent into a run show inside its reply, so everything else here sees requests and replies in turn.
  const conversationMessages = useMemo(() => allMessages?.filter(({ steeredInto }) => !steeredInto), [allMessages]);
  // List still loading, or an existing conversation's messages not in yet: a send
  // would open a new conversation. An empty loaded list (`[]`)
  // has nothing to wait for. A failed query throws rather than staying undefined.
  const waitingForMessages =
    conversations === undefined ||
    (Boolean(activeConversationId) && conversationMessages === undefined);
  // For a send in flight, whose closure still holds the messages from when it began.
  const latestMessages = useRef(allMessages);
  const latestQueue = useRef(queue);
  useEffect(() => {
    latestMessages.current = allMessages;
    latestQueue.current = queue;
  }, [allMessages, queue]);

  // The message being sent shows at once, until its saved copy arrives; the
  // request saves it only after a few server round-trips.
  const [pending, setPending] = useState<PendingMessage | null>(null);
  // Why the last message was not sent, shown in the conversation it was for.
  const [failure, setFailure] = useState<
    (SendFailure & { conversationId: Id<"conversations"> | null }) | null
  >(null);
  const userCount =
    conversationMessages?.filter((message) => message.role === "user").length ?? 0;

  // Messages already there when a conversation opens are history; only those
  // that arrive while it is open animate in.
  const [history, setHistory] = useState<{
    conversationId: Id<"conversations"> | null;
    messageIds: ReadonlySet<string>;
  } | null>(null);
  if (conversationMessages && history?.conversationId !== activeConversationId) {
    setHistory({
      conversationId: activeConversationId,
      messageIds: new Set(conversationMessages.map((message) => message._id)),
    });
  }

  // Resolves file ids in agent text to paths, and step chips back to files.
  const files = useFiles(projectId);
  // Not useEditor: it draws every message again on each change of tab.
  const openFile = useEditorStore((state) => state.openFile);
  const { pathOf, idOfPath } = useMemo(() => {
    const index = buildPathIndex(files ?? []);
    const ids = new Map<string, Id<"files">>();
    for (const file of files ?? []) {
      if (file.type === "file") ids.set(index(file._id) ?? file.name, file._id);
    }
    return { pathOf: index, idOfPath: ids };
  }, [files]);

  // Wait for the project, and its files unless it's an import (those load
  // after the import), so the starters don't swap while loading.
  const project = useProject(projectId);
  const importing = project ? isImporting(project) : false;
  const starters =
    project && (project.importStatus || files !== undefined)
      ? chatStarters({
          name: project.name,
          imported: Boolean(project.importStatus),
          hasFiles: Boolean(files?.length),
        })
      : null;
  // No conversation yet (import, Duplicate, Remix, blank create) or an empty one.
  const isEmpty = activeConversationId
    ? conversationMessages?.length === 0
    : conversations !== undefined;

  const handleOpenFile = (path: string) => {
    const fileId = idOfPath.get(path);
    if (!fileId) return;
    openFile(projectId, fileId, { pinned: true });
    // The workspace may be on Preview (a run switches to it) or, below desktop, on Chat.
    useCommandPalette.getState().commands["show-code"]?.();
  };

  // A run counts as running until the server says it ended, however quiet it is.
  // An answer beside it (ADR 0024) isn't the run: only Stop is for both, and stays while either goes.
  const processingMessage = conversationMessages?.findLast(
    (msg) => msg.status === "processing" && !msg.aside
  );
  const isProcessing = Boolean(processingMessage);
  const [delivery, setDelivery] = useDelivery(processingMessage?.mode === "swarm");
  const stoppable = processingMessage ?? conversationMessages?.findLast((msg) => msg.status === "processing");
  const canStop = Boolean(stoppable);

  // Reset when Send turns into Stop, for the Stop grace period.
  const pressStopRef = useRef(pressToStop(0));
  useEffect(() => {
    if (canStop) pressStopRef.current = pressToStop(Date.now());
  }, [canStop]);

  // The run a Stop was sent for: "Stopping…" until its status changes.
  const [stoppingId, setStoppingId] = useState<Id<"messages"> | null>(null);
  const stopping = canStop && stoppable?._id === stoppingId;

  const handleCancel = async (source: CancelSource) => {
    if (source === "button" && pressStopRef.current() === "confirm") {
      toast("Press Stop again to stop", { id: ESC_TOAST_ID, duration: ESC_CONFIRM_MS });
      return;
    }
    setStoppingId(stoppable?._id ?? null);
    try {
      // No answer in time: offer Stop again if the run is still going.
      if (!(await cancelRun(projectId, source))) setStoppingId(null);
    } catch {
      setStoppingId(null);
      toast.error("Unable to cancel request");
    }
  };

  /** The bot whose run a message here waits for: nothing else in this chat stops it. */
  const handleStopBot = async () => {
    try {
      await cancelRun(projectId, "button");
      panelRef.current?.querySelector<HTMLElement>("textarea[name=message]")?.focus();
    } catch {
      toast.error("Couldn't stop the bot. Try again in a moment.");
    }
  };

  const handleStopAndUndo = async () => {
    if (!processingMessage || stopUndoPending.current) return;
    stopUndoPending.current = true;
    setStoppingAndUndoing(true);
    try {
      const result = await stopAndUndoRun(projectId, processingMessage._id);
      if (!result) {
        toast.info("No answer about the restore yet. Check your files before you continue.");
        return;
      }
      const { undoCheckpointId } = result;
      if (!undoCheckpointId) {
        toast.error("Run stopped, but its checkpoint is no longer available");
        return;
      }
      toast.success("Run stopped and restored", {
        action: undoAction(() => {
          restoreCheckpoint({ checkpointId: undoCheckpointId }).then(
            () => toast.success("Restore undone"),
            () => toast.error("Couldn't undo the restore"),
          );
        }),
      });
    } catch {
      toast.error("Couldn't stop and restore the run");
    } finally {
      stopUndoPending.current = false;
      setStoppingAndUndoing(false);
    }
  };

  // Esc twice stops a running agent, from the composer or the document, but
  // only when focus isn't elsewhere (a dialog or the editor), where Esc means
  // something else.
  const panelRef = useRef<HTMLDivElement>(null);
  const helper = useOpenHelper(conversationMessages);
  const covered = helper !== null;
  useHelperFocus(panelRef, helper?.path.at(-1)?._id);
  // Coming back, the chat moves in from the other side. Not when it first shows.
  const [wasCovered, setWasCovered] = useState(covered);
  if (covered && !wasCovered) setWasCovered(true);
  useEffect(() => {
    // In a helper's window Esc goes back.
    if (!canStop || stopping || covered) return;
    const pressEscape = escapeToStop();
    const onKeyDown = (event: KeyboardEvent) => {
      const active = document.activeElement;
      const inPanel =
        !active || active === document.body || panelRef.current?.contains(active);
      if (!inPanel) return;
      const press = pressEscape(event);
      if (press === "confirm") {
        // Phones have no Esc key, and the toast covers the bottom tabs.
        if (window.innerWidth >= 768) {
          toast("Press Esc again to stop", { id: ESC_TOAST_ID, duration: ESC_CONFIRM_MS });
        }
      } else if (press === "stop") {
        toast.dismiss(ESC_TOAST_ID);
        void handleCancel("esc");
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      toast.dismiss(ESC_TOAST_ID);
    };
    // handleCancel only depends on projectId and the message it stops.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canStop, stopping, covered, stoppable?._id, projectId]);

  /** Puts a picked task in the message box of a new chat, to read and edit before it is sent. */
  const startFromTask = async (request: string) => {
    // An empty chat is a new one already.
    const conversationId = isEmpty && activeConversationId ? activeConversationId : await handleCreateConversation();
    if (!conversationId) return;
    appendChatDraftText(chatDraftKey(projectId, conversationId), request);
    if (detectCredential(request).detected) {
      toast.warning("This task seems to hold a password or key. Take it out before you send the message.");
    }
    requestAnimationFrame(() => panelRef.current?.querySelector("textarea")?.focus());
  };

  const { toggleQuiet } = useQuietChat();
  useProjectCommands({
    "new-conversation": () => {
      if (!creating.current) void handleCreateConversation();
    },
    "new-lead-chat": () => setLeadOpen(true),
    "start-from-task": () => setTasksOpen(true),
    "past-conversations": () => setPastConversationsOpen(true),
    "version-history": () => setCheckpointHistoryOpen(true),
    "quiet-chat": toggleQuiet,
  });

  /**
   * Sends a message to the active conversation (creating one if needed).
   * Resolves to "sent", "failed" (saved, but the reply is marked failed with a
   * retry action), "blocked" (not saved: it contained a credential, no
   * conversation could be created, or the request errored), or "unknown" (no
   * answer, and the message hasn't shown up in the chat).
   */
  const sendMessage = async (
    text: string,
    images?: Id<"_storage">[],
    mode?: MessageMode,
    model: AgentModelChoice = agentModel,
    elements?: SelectedElement[],
    // The composer shows its own failures in place; other sends may have no composer in view.
    inComposer = false,
    delivery?: Delivery,
    goal?: GoalLimits,
    replace?: Rerun["replace"],
  ): Promise<SendResult> => {
    // Nobody can write in a bot's chat, so what comes from outside this panel goes to the user's own.
    let conversationId = botChat ? ownConversationId : activeConversationId;
    if (botChat && conversationId) selectConversation(projectId, conversationId);
    const epoch = chatDraftEpoch();
    const fail = (failure: SendFailure) => {
      // The row is enough only while this instance still shows that conversation.
      const showing =
        live.current &&
        isChatComposerShowing(chatDraftKey(projectId, conversationId));
      // Keep the reason for that conversation even if another one is open.
      if (inComposer && live.current) setFailure({ ...failure, conversationId });
      if (!(inComposer && showing)) toast[failure.result === "unknown" ? "warning" : "error"](failure.message);
      if (failure.credential) openIntegrations();
      return failure.result;
    };
    setFailure((current) => (current && current.conversationId !== conversationId ? current : null));

    if (detectCredential(text).detected) return fail(CREDENTIAL_FAILURE);
    if (!navigator.onLine) return fail(OFFLINE_FAILURE);
    if (waitingForMessages) return "blocked";

    if (!conversationId) {
      conversationId = await handleCreateConversation();
      if (!conversationId) {
        return "blocked";
      }
    }

    // Trigger Inngest function via API
    try {
      await ky.post("/api/messages", {
        json: {
          conversationId,
          message: text,
          model,
          images,
          elements: elements?.length ? elements : undefined,
          mode,
          delivery,
          goal,
          replace,
        },
        timeout: SEND_TIMEOUT_MS,
        retry: 0,
      });
      return "sent";
    } catch (error) {
      const failure = await sendFailure(error);
      // The answer got lost, but the message itself is already in the chat.
      // Only once this conversation's messages had loaded at submit: otherwise an
      // older identical line would look like this send.
      const arrived =
        allMessages !== undefined &&
        (latestMessages.current?.some(
          (message) =>
            message.role === "user" &&
            message.conversationId === conversationId &&
            message.content === text &&
            !allMessages.some(({ _id }) => _id === message._id),
        ) ||
          (conversationId === activeConversationId &&
            latestQueue.current?.some(
              ({ _id, content }) => content === text && !queue?.some((waiting) => waiting._id === _id),
            )));
      if (arrived && failure.result !== "failed") {
        if (chatDraftEpoch() === epoch) {
          updateChatDraft(chatDraftKey(projectId, conversationId), { unconfirmed: undefined });
        }
        return "sent";
      }
      if (failure.result === "unknown" && chatDraftEpoch() === epoch) {
        updateChatDraft(chatDraftKey(projectId, conversationId), { unconfirmed: true });
      }
      return fail(failure);
    }
  };

  // Panels outside the chat hold their sends (the preview's Fix) while one is in flight.
  useEffect(() => {
    useChatStore.setState({ sendPending: pending !== null });
  }, [pending]);

  // Messages queued from outside the chat ("Ask agent to fix", #300; the
  // preview's "Fix with AI", #223) are sent once the agent is free, through the
  // same path as a typed one, leaving the composer draft alone. Like a typed
  // message, it shows at once as pending.
  const queuedMessage = useChatStore((state) => state.queuedMessage);
  useEffect(() => {
    // Wait for the conversation list, or the send would open a new conversation.
    if (
      !queuedMessage ||
      queuedMessage.sending ||
      pending ||
      isProcessing ||
      waitingForMessages ||
      conversations === undefined
    ) {
      return;
    }
    // Syncing with the chat store: the send is the external effect.
    sendQueuedMessage(projectId, async (text) => {
      setPending({ text, imageUrls: [], userCount, waits: importing });
      const epoch = chatDraftEpoch();
      try {
        const result = await sendMessage(text);
        // The queue slot is cleared either way; an unanswered send stays in the box.
        if (result === "unknown" && chatDraftEpoch() === epoch) {
          appendChatDraftText(draftKey, text);
          updateChatDraft(draftKey, { unconfirmed: true });
        }
        // It is in the chat now. One that was refused leaves the user where they can send it again.
        if (result === "sent" || result === "failed") closeHelper();
        return result;
      } finally {
        setPending(null);
      }
    }).catch(() => toast.error("Message failed to send"));
    // sendMessage is recreated every render; the queued message is what matters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [queuedMessage, pending, isProcessing, waitingForMessages, conversations, projectId]);

  const handleSubmit = async (message: PromptInputMessage) => {
    if (creating.current && showingPendingNew) {
      toast.info("Wait until the new conversation is ready.");
      throw new Error("New conversation not ready");
    }
    // Keep the typed text: PromptInput clears the box when submit returns.
    if (waitingForMessages) throw new Error("Messages not loaded");
    // An empty box during a run: Enter never stops it.
    const { contexts: codes, elements: picked } = readChatDraft(draftKey);
    if (!message.text.trim() && !message.files.length && !codes.length && !picked.length) return;
    // The box has the button for it (ComposerSecretNote).
    if (findPastedSecret(message.text)) {
      toast.error("This message holds a key. Store it with the button above your text, then send.");
      throw new Error("Message holds a key");
    }
    // One send at a time (the empty state's prompts bypass the disabled Send).
    if (pending || sending.current) {
      toast.info("Wait until this message finishes sending.");
      throw new Error("Send already in flight");
    }
    sending.current = true;

    const epoch = chatDraftEpoch();
    const draft = readChatDraft(draftKey);
    const { contexts, elements } = draft;
    let finalMessage = message.text;
    if (contexts.length > 0) {
      const contextStrs = contexts.map(contextText);
      // Leading /skill tokens stay first so the server still reads them.
      const { names, rest } = splitSlashSkills(finalMessage);
      const skills = names.map((name) => `/${name} `).join("");
      finalMessage = `${skills}${contextStrs.join("\n\n")}\n\n${rest}`;
    }

    setPending({
      text: finalMessage,
      imageUrls: message.files.map((file) => file.url),
      elements,
      userCount,
      waits: (isProcessing && delivery !== "aside") || importing,
    });
    // A starter prompt sends its own text and leaves a typed one in the box.
    // Words typed while images were read stay; the sent prefix does not.
    const leftover = draft.text.startsWith(message.text) ? draft.text.slice(message.text.length) : draft.text;
    const imageIds = leavingDraftImages(draftKey, message.files);
    updateChatDraft(draftKey, {
      text: leftover,
      contexts: [],
      elements: [],
      imageIds: draft.imageIds.filter((id) => !imageIds.includes(id)),
      unconfirmed: undefined,
    });
    let result: SendResult = "blocked";
    try {
      let images: Id<"_storage">[] | undefined;
      if (message.files.length > 0) {
        images = await uploadMessageImages(message.files);
      }

      result = await sendMessage(
        finalMessage,
        images,
        mode === "build" ? undefined : mode,
        undefined,
        elements,
        true,
        isProcessing ? delivery : undefined,
      );
      // PromptInput removes what it sent unless this throws. A "failed" message is in the chat, pictures too.
      if ((result === "blocked" || result === "unknown") && images) throw new Error("Message not sent");
    } finally {
      sending.current = false;
      setPending(null);
      // A message that wasn't saved, or may not be, goes back to the composer, before anything typed since.
      if ((result === "blocked" || result === "unknown") && chatDraftEpoch() === epoch) {
        restoreChatDraft(draftKey, { ...draft, text: message.text, imageIds });
      } else forgetDraftImages(imageIds);
    }
  }

  /** Sends a goal's first round; false when nothing was sent, so its dialog stays open. */
  const startGoal = async (text: string, limits: GoalLimits) => {
    if (pending || sending.current) {
      toast.info("Wait until this message finishes sending.");
      return false;
    }
    sending.current = true;
    try {
      const result = await sendMessage(text, undefined, undefined, undefined, undefined, false, undefined, limits);
      return result === "sent" || result === "failed";
    } finally {
      sending.current = false;
    }
  };

  const resendPrompt = async (prompt: ChatMessage, mode?: MessageMode, model?: AgentModelChoice) => {
    // One send at a time, as in handleSubmit: a double click would start a second paid run.
    if (pending || sending.current) return false;
    sending.current = true;
    setPending({
      text: prompt.content,
      imageUrls: prompt.imageUrls ?? [],
      elements: prompt.elements,
      userCount,
      waits: (isProcessing && !prompt.aside) || importing,
    });
    try {
      return (await sendMessage(prompt.content, prompt.images, mode, model, prompt.elements, false, prompt.aside ? "aside" : undefined)) === "sent";
    } finally {
      sending.current = false;
      setPending(null);
    }
  };

  const findRerun = (requestId: Id<"messages">) =>
    allMessages && checkpoints
      ? rerunOf(allMessages, requestId, (replyId) => checkpointByMessage.get(replyId as Id<"messages">)?._id)
      : null;
  const rerun = rerunId ? findRerun(rerunId) : null;

  /** Sends a request in the place of the old one. False when nothing was sent, so the dialog keeps the text. */
  const runAgain = async ({ images, elements, mode, replace }: Rerun, text: string, model: AgentModelChoice) => {
    if (pending || sending.current) return false;
    sending.current = true;
    // Holds other sends. It never shows in the chat: the old request is there until the new one takes its place.
    setPending({ text, imageUrls: [], userCount: -1 });
    try {
      const result = await sendMessage(text, images, mode, model, elements, false, undefined, undefined, replace);
      return result === "sent" || result === "failed";
    } finally {
      sending.current = false;
      setPending(null);
    }
  };

  const resend = useResend({ messages: conversationMessages, agentModel, resendPrompt, onModelChange: setAgentModel });
  const rerunReply = rerun?.content.startsWith(CONTINUE_MESSAGE) && allMessages?.find(({ _id }) => _id === rerun.replyId);
  const rerunModel = rerunReply ? resend.keptModel(rerunReply) : undefined;

  /** Throws (keeping the attachments) when the images can't be sent. */
  const uploadMessageImages = async (files: FileUIPart[]) => {
    if (!acceptsImages) {
      toast.error("This model can't read images. Pick a vision model to send them.");
      throw new Error("Model lacks vision");
    }
    try {
      return await uploadImages(files);
    } catch (error) {
      toast.error("Image upload failed");
      throw error;
    }
  };

  /** Its own button, not the form's submit, so Enter never stops a run (#257). */
  const runRow = canStop && (
    <RunRow
      onStop={() => void handleCancel("button")}
      onStopAndUndo={
        processingMessage && checkpointByMessage.has(processingMessage._id)
          ? () => void handleStopAndUndo()
          : undefined
      }
      stopping={stopping}
      stoppingAndUndoing={stoppingAndUndoing}
    />
  );

  return (
    <>
      <PastConversationsDialog
        projectId={projectId}
        open={pastConversationsOpen}
        onOpenChange={setPastConversationsOpen}
        onSelect={(id) => selectConversation(projectId, id)}
      />
      <GithubIssuesDialog
        key={projectId}
        projectId={projectId}
        open={tasksOpen}
        onOpenChange={setTasksOpen}
        onPick={(request) => void startFromTask(request)}
      />
      <CheckpointHistoryDialog
        projectId={projectId}
        checkpoints={checkpoints}
        open={checkpointHistoryOpen}
        onOpenChange={setCheckpointHistoryOpen}
        onRestore={(checkpoint) => {
          setCheckpointHistoryOpen(false);
          setRestoreTarget(checkpoint);
        }}
        disabled={isProcessing}
      />
      <RestoreCheckpointDialog
        checkpoint={restoreTarget}
        onOpenChange={(open) => !open && setRestoreTarget(null)}
      />
      <LeadChatDialog projectId={projectId} open={leadOpen} onOpenChange={setLeadOpen} onCreated={(id) => selectConversation(projectId, id)} />
      <GoalDialog open={goalOpen} onOpenChange={setGoalOpen} ownKey={Boolean(agentModel.keyId)} onStart={startGoal} />
      <RerunDialog
        rerun={rerun}
        model={rerunModel ?? agentModel}
        busy={projectRunning || importing || (pending !== null && pending.userCount !== -1)}
        onClose={() => setRerunId(null)}
        onRun={runAgain}
      />
      <LiveStepsPreload projectId={projectId} />
      <div data-testid="chat-panel" className="@container relative h-full overflow-hidden bg-sidebar">
      {/* Stays in place under a helper's window, so its scroll position and the draft do too. */}
      <div
        ref={panelRef}
        className={cn(
          // Without a transition it is visible at once, so it can take the focus back.
          "flex h-full flex-col transition-none",
          covered ? "invisible" : wasCovered && "animate-in fade-in-0 slide-in-from-left-3 duration-200 motion-reduce:animate-none",
        )}
      >
        {/* As high as the top bar beside it, so one line runs under both. */}
        <div className={cn("flex shrink-0 items-center border-b pl-4 pr-2", actionsInSheet ? "h-10" : "h-13")}>
          {!actionsInSheet && (
            <Link href="/" className="mr-3.5 shrink-0 rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring">
              <CodenayaLogo size={22} />
            </Link>
          )}
          <div className="min-w-0 flex-1 truncate text-sm font-medium">
            {activeConversation?.title ?? DEFAULT_CONVERSATION_TITLE}
          </div>
          <div className={actionsInSheet ? "hidden @3xl/ide:flex items-center" : "flex items-center"}>
            <ChatViewButtons />
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label="Version history"
              title="Version history"
              className="rounded-sm text-muted-foreground hover:text-foreground"
              onClick={() => setCheckpointHistoryOpen(true)}
            >
              <ClockArrowUpIcon className="size-4" />
            </Button>
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label="Past conversations"
              title="Past conversations"
              className="rounded-sm text-muted-foreground hover:text-foreground"
              onClick={() => setPastConversationsOpen(true)}
            >
              <HistoryIcon className="size-4" />
            </Button>
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label="New conversation"
              title="New conversation"
              className="rounded-sm text-muted-foreground hover:text-foreground"
              onClick={() => {
                if (!creating.current) void handleCreateConversation();
              }}
            >
              <PlusIcon className="size-4" />
            </Button>
          </div>
        </div>
        {activeConversationId && isLead && (
          <LeadChatList conversationId={activeConversationId} onSelect={(id) => selectConversation(projectId, id)} />
        )}
        {activeConversation?.startedBy && (
          <LeadLink leadId={activeConversation.startedBy} onSelect={(id) => selectConversation(projectId, id)} />
        )}
        <ChatTranscript
          projectId={projectId}
          conversationId={activeConversationId}
          panelRef={panelRef}
          draftKey={draftKey}
          messages={conversationMessages}
          history={history?.messageIds}
          pending={pending}
          userCount={userCount}
          emptyState={
            isEmpty && starters && (!pending || pending.waits) && (
              <ChatEmptyState
                starters={starters}
                onSelect={(prompt) => void handleSubmit({ text: prompt, files: [] })}
                onStartFromTask={files?.length ? () => setTasksOpen(true) : undefined}
                onNewLead={files?.length && !isLead ? () => setLeadOpen(true) : undefined}
              >
                {idOfPath.has(BRAND_FILE) && (
                  <MakeItMineCard
                    idOfPath={idOfPath}
                    onDescribe={(prompt) => void handleSubmit({ text: prompt, files: [] })}
                  />
                )}
              </ChatEmptyState>
            )
          }
          running={isProcessing}
          busy={projectRunning || importing || Boolean(queue?.some(({ paused }) => paused === undefined))}
          botChat={botChat}
          checkpoints={checkpoints && checkpointByMessage}
          onRestore={setRestoreTarget}
          onOpenHistory={() => setCheckpointHistoryOpen(true)}
          pathOf={pathOf}
          onOpenFile={handleOpenFile}
          resend={resend}
          onRerun={
            botChat || projectRunning || importing || !checkpoints
              ? undefined
              : (requestId) => {
                  if (findRerun(requestId)) setRerunId(requestId);
                  else toast.error(RERUN_REFUSALS.tooFar.error);
                }
          }
          // A lead chat builds nothing: it starts chats that do.
          onBuildPlan={isLead ? undefined : async (build) => {
            setMode("build");
            return (await sendMessage(build)) === "sent";
          }}
          // A lead chat always plans, and shows no switch for the mode the other chats use.
          onPlanMode={() => !isLead && setMode("plan")}
          covered={covered}
        />
        {botChat ? (
          <BotChatNote onLeave={leaveBotChat}>{runRow}</BotChatNote>
        ) : (
        <ChatComposer
          projectId={projectId}
          conversationId={showingPendingNew ? null : activeConversationId}
          adoptNewDraft={!openingConversation}
          onSubmit={handleSubmit}
          sending={pending !== null}
          running={isProcessing}
          importing={importing}
          delivery={delivery}
          onDeliveryChange={setDelivery}
          waitingForMessages={waitingForMessages}
          mode={mode}
          onModeChange={isLead ? undefined : setMode}
          swarmEnabled={swarmEnabled}
          model={agentModel}
          onModelChange={setAgentModel}
          acceptsImages={acceptsImages}
          visionSwitch={visionSwitch}
          onSetGoal={isLead || isProcessing || waitingForMessages || goal?.status === "active" ? undefined : () => setGoalOpen(true)}
          notices={
            <ChatNotices
              projectId={projectId}
              conversationId={showingPendingNew ? null : activeConversationId}
              model={agentModel}
              mode={mode}
              continuingSwarm={processingMessage?.creditAdmission?.swarm === true}
              covered={covered}
            />
          }
        >
          {((failure && failure.conversationId === activeConversationId) || unconfirmed) && (
            <SendFailureRow
              failure={failure && failure.conversationId === activeConversationId ? failure : UNKNOWN_OUTCOME}
              onDismiss={() => {
                setFailure(null);
                updateChatDraft(draftKey, { unconfirmed: undefined });
                panelRef.current?.querySelector("textarea")?.focus();
              }}
            />
          )}
          {runRow}
          {/* Once it ended, until the user dismisses it or writes something new. */}
          {goal && goal._id !== dismissedGoal && goalShown(goal, conversationMessages) && (
            <GoalRow
              key={goal._id}
              goal={goal}
              waiting={queue?.some((message) => message.goal) ?? false}
              running={processingMessage?.goalId === goal._id}
              onDismiss={() => {
                setDismissedGoal(goal._id);
                panelRef.current?.querySelector<HTMLElement>("textarea[name=message]")?.focus();
              }}
            />
          )}
          <MessageQueueList
            key={activeConversationId}
            conversationId={activeConversationId}
            // The goal's own row shows its next round.
            queue={queue?.filter((message) => !message.goal) ?? []}
            adding={pending?.waits ? pending.text : undefined}
            running={projectRunning || importing}
            importing={importing}
            elsewhere={projectRunning && !isProcessing}
            byBot={runState?.byBot ?? false}
            onStopBot={handleStopBot}
            onLostEdit={(text, waiting) => {
              // In the box it could be sent a second time.
              if (waiting) {
                toast.info("Your change to the waiting message was not saved.");
                return;
              }
              appendChatDraftText(draftKey, text);
              toast.info("That message is no longer waiting. Your change is in the box.");
            }}
            onDone={() => panelRef.current?.querySelector<HTMLElement>("textarea[name=message]")?.focus()}
          />
        </ChatComposer>
        )}
      </div>
      {helper && <HelperWindows helper={helper} draftKey={draftKey} onOpenFile={handleOpenFile} />}
      </div>
    </>
  );
};
