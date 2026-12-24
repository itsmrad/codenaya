import ky from "ky";
import Link from "next/link";
import { toast } from "sonner";
import { useEffect, useMemo, useRef, useState } from "react";
import { ClockArrowUpIcon, HistoryIcon, PlusIcon } from "lucide-react";
import type { FileUIPart } from "ai";

import {
  Conversation,
  ConversationContent,
  ConversationScrollButton,
} from "@/components/ai-elements/conversation";
import type { PromptInputMessage } from "@/components/ai-elements/prompt-input";
import { CodenayaLogo } from "@/components/codenaya-logo";
import { Button } from "@/components/ui/button";
import { useCommandPalette, useProjectCommands } from "@/lib/command-palette";
import { cn } from "@/lib/utils";
import { ApprovalPrompt } from "@/features/integrations/components/approval-prompt";
import { useProjectIntegrations } from "@/features/integrations/components/project-integrations-context";
import {
  useAiProviderKeys,
  usePlatformModelsOrCatalog,
} from "@/features/ai-providers/hooks/use-ai-providers";
import { modelAcceptsImages, modelIdsFor } from "@/features/ai-providers/registry";
import { resolveCatalogModel } from "@/features/ai-providers/platform";
import { detectCredential } from "@/features/integrations/credential-guard";
import { FreeLimitsNote } from "@/features/billing/components/free-limits-note";
import { useEditorStore } from "@/features/editor/store/use-editor-store";
import { useFiles } from "@/features/projects/hooks/use-files";
import { MakeItMineCard } from "@/features/templates/components/make-it-mine-card";
import { BRAND_FILE } from "@/features/templates/make-it-mine";
import { useProject } from "@/features/projects/hooks/use-projects";
import { useEnabledSkillNames } from "@/features/skills/components/skill-slash-menu";
import { splitSlashSkills } from "@/features/skills/parse-slash";

import {
  useActiveRun,
  useConversation,
  useConversations,
  useCreateConversation,
  useMessages,
  useRunState,
} from "../hooks/use-conversations";
import { useDelivery, useQueuedMessages } from "../hooks/use-message-queue";
import type { Delivery } from "../message-queue";
import { useChatGoal } from "../hooks/use-chat-goal";
import type { GoalLimits } from "../goal";

import { Doc, Id } from "../../../../convex/_generated/dataModel";
import { DEFAULT_CONVERSATION_TITLE } from "../constants";
import { PastConversationsDialog } from "./past-conversations-dialog";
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
import { useAgentModel } from "../hooks/use-agent-model";
import { useSwarmEnabled } from "../hooks/use-agent-tasks";
import { ChatComposer } from "./chat-composer";
import { GoalDialog, GoalRow } from "./chat-goal";
import { RunRow, SendFailureRow } from "./composer-tray";
import { MessageQueueList } from "./message-queue-list";
import { LowCreditsNotice } from "./low-credits-notice";
import type { ComposerMode } from "./plan-mode-toggle";
import {
  type MessageMode,
  diagnoseStuckMessage,
} from "../plan-mode";
import { type AgentModelChoice, nextTier } from "../agent-models";
import {
  CREDENTIAL_FAILURE,
  OFFLINE_FAILURE,
  SEND_TIMEOUT_MS,
  UNKNOWN_OUTCOME,
  type SendFailure,
  sendFailure,
} from "../send-failure";
import { buildPathIndex, stuckFilePath } from "../agent-steps";
import { AssistantMessage, UserMessage } from "./chat-message";
import { parseSuggestion, type SuggestionAction } from "../suggestions";
import { ChatEmptyState } from "./chat-empty-state";
import { chatStarters } from "../chat-starters";
import { type CancelSource, cancelRun, ESC_CONFIRM_MS, escapeToStop, pressToStop, stopAndUndoRun } from "../run-cancel";
import { type Checkpoint, undoAction, useRestoreCheckpoint, useCheckpoints } from "../hooks/use-checkpoints";
import {
  CheckpointHistoryDialog,
  RestoreCheckpointDialog,
} from "./checkpoint-dialogs";
import { useUploadChatImages } from "../hooks/use-chat-images";
import { useProjectNotes } from "@/features/projects/hooks/use-project-notes";
import { type NoteDraft, ProjectNoteDialog } from "@/features/projects/components/project-notes";
import {
  dismissNoteProposal,
  isNoteProposalDismissed,
} from "@/features/projects/utils/note-proposals";
import { looksLikeLastingPreference } from "@/features/projects/notes";
import type { SelectedElement } from "../selected-elements";
import { visionSwitchTarget } from "../vision-switch";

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
  // A next-step chip's IDE action; false when this page doesn't offer it, so
  // the chip fills the composer instead.
  const runSuggestionAction = (action: SuggestionAction) => {
    if (action.kind === "connect") {
      // shortcut: opens the dialog without the provider picked; use
      // CONNECTORS' integrationLink once its ?integrations= handling lands,
      // keeping the other query params (engine).
      openIntegrations();
      return true;
    }
    const run = useCommandPalette.getState().commands[action.kind];
    run?.();
    return Boolean(run);
  };
  const [agentModel, setAgentModel] = useAgentModel();
  const skillNames = useEnabledSkillNames(projectId);
  const uploadImages = useUploadChatImages(projectId);
  // null: an older backend without notes, so the actions stay hidden (#630).
  const notes = useProjectNotes(projectId);
  const [noteDraft, setNoteDraft] = useState<NoteDraft | null>(null);
  const [dismissedProposalId, setDismissedProposalId] = useState<string | null>(null);
  const dismissProposal = (messageId: string) => {
    dismissNoteProposal(projectId, messageId);
    setDismissedProposalId(messageId);
  };
  const [chosenMode, setMode] = useState<ComposerMode>("build");
  const swarmEnabled = useSwarmEnabled();
  // Swarm switched off mid-draft falls back to Build.
  const mode = chosenMode === "swarm" && !swarmEnabled ? "build" : chosenMode;
  // A key still loading (or gone) is left to the server to check.
  const modelKeys = useAiProviderKeys();
  const platform = usePlatformModelsOrCatalog();
  const modelKey = modelKeys?.find((key) => key._id === agentModel.keyId);
  const acceptsImages = !agentModel.keyId
    ? resolveCatalogModel(platform, agentModel.modelId).vision
    : !modelKey || modelAcceptsImages(agentModel.modelId, modelKey);
  const visionSwitch = acceptsImages ? undefined : visionSwitchTarget(agentModel, platform, modelKey);
  const selectedConversationId = useChatStore((state) => state.selectedConversations[projectId]) ?? null;
  const selectConversation = useChatStore((state) => state.selectConversation);
  const [
    pastConversationsOpen,
    setPastConversationsOpen
  ] = useState(false);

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
  const [openingConversation, setOpeningConversation] = useState(false);
  const [openingFrom, setOpeningFrom] = useState<Id<"conversations"> | null>(null);
  const creating = useRef<Promise<Id<"conversations"> | null> | null>(null);
  const checkpointByMessage = useMemo(
    () => new Map(checkpoints?.map((checkpoint) => [checkpoint.messageId, checkpoint])),
    [checkpoints],
  );

  const createConversation = useCreateConversation();
  const conversations = useConversations(projectId);

  const activeConversationId =
    selectedConversationId ?? conversations?.[0]?._id ?? null;

  const activeConversation = useConversation(activeConversationId);
  // The draft's text is the composer's alone: reading it here would re-render every message per keystroke.
  // The pending "new" draft shows only while the chat that was open at the click is still open.
  const showingPendingNew = openingConversation && activeConversationId === openingFrom;
  const draftKey = chatDraftKey(projectId, showingPendingNew ? null : activeConversationId);
  const queue = useQueuedMessages(activeConversationId);
  const goal = useChatGoal(activeConversationId);
  const [goalOpen, setGoalOpen] = useState(false);
  const [dismissedGoal, setDismissedGoal] = useState<Id<"chatGoals"> | null>(null);
  const projectRunning = useRunState(projectId)?.isRunning ?? false;
  const unconfirmed = useUnconfirmed(draftKey);
  const allMessages = useMessages(activeConversationId);
  // Those sent into a run show inside its reply, so everything else here sees requests and replies in turn.
  const conversationMessages = useMemo(() => allMessages?.filter(({ steeredInto }) => !steeredInto), [allMessages]);
  const [delivery, setDelivery] = useDelivery();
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
  const [pending, setPending] = useState<{
    text: string;
    imageUrls: string[];
    elements?: SelectedElement[];
    userCount: number;
    /** Sent during a run: it shows in the queue, not in the chat. */
    waits?: boolean;
  } | null>(null);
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
  const processingMessage = conversationMessages?.findLast(
    (msg) => msg.status === "processing"
  );
  const isProcessing = Boolean(processingMessage);

  // Reset when Send turns into Stop, for the Stop grace period.
  const pressStopRef = useRef(pressToStop(0));
  useEffect(() => {
    if (isProcessing) pressStopRef.current = pressToStop(Date.now());
  }, [isProcessing]);

  // The run a Stop was sent for: "Stopping…" until its status changes.
  const [stoppingId, setStoppingId] = useState<Id<"messages"> | null>(null);
  const stopping = isProcessing && processingMessage?._id === stoppingId;

  const handleCancel = async (source: CancelSource) => {
    if (source === "button" && pressStopRef.current() === "confirm") {
      toast("Press Stop again to stop", { id: ESC_TOAST_ID, duration: ESC_CONFIRM_MS });
      return;
    }
    setStoppingId(processingMessage?._id ?? null);
    try {
      // No answer in time: offer Stop again if the run is still going.
      if (!(await cancelRun(projectId, source))) setStoppingId(null);
    } catch {
      setStoppingId(null);
      toast.error("Unable to cancel request");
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
  useEffect(() => {
    if (!isProcessing || stopping) return;
    const pressEscape = escapeToStop();
    const onKeyDown = (event: KeyboardEvent) => {
      const active = document.activeElement;
      const inPanel =
        !active || active === document.body || panelRef.current?.contains(active);
      if (!inPanel) return;
      const press = pressEscape(event);
      if (press === "confirm") {
        toast("Press Esc again to stop", { id: ESC_TOAST_ID, duration: ESC_CONFIRM_MS });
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
    // handleCancel only depends on projectId and the processing message.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isProcessing, stopping, processingMessage?._id, projectId]);

  const handleCreateConversation = () => {
    if (creating.current) return creating.current;
    setOpeningFrom(activeConversationId);
    setOpeningConversation(true);
    creating.current = (async () => {
      try {
        const newConversationId = await createConversation({
          projectId,
          title: DEFAULT_CONVERSATION_TITLE,
        });
        selectConversation(projectId, newConversationId);
        return newConversationId;
      } catch {
        toast.error("Unable to create new conversation");
        return null;
      } finally {
        creating.current = null;
        setOpeningConversation(false);
      }
    })();
    return creating.current;
  };

  useProjectCommands({
    "new-conversation": () => {
      if (!creating.current) void handleCreateConversation();
    },
    "past-conversations": () => setPastConversationsOpen(true),
    "version-history": () => setCheckpointHistoryOpen(true),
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
  ): Promise<SendResult> => {
    let conversationId = activeConversationId;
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
      setPending({ text, imageUrls: [], userCount });
      const epoch = chatDraftEpoch();
      try {
        const result = await sendMessage(text);
        // The queue slot is cleared either way; an unanswered send stays in the box.
        if (result === "unknown" && chatDraftEpoch() === epoch) {
          appendChatDraftText(draftKey, text);
          updateChatDraft(draftKey, { unconfirmed: true });
        }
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
      const contextStrs = contexts.map(
        (c) => `File: ${c.fileName} (Lines ${c.startLine}-${c.endLine})\n\`\`\`\n${c.content}\n\`\`\``
      );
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
      waits: isProcessing,
    });
    // A starter prompt sends its own text and leaves a typed one in the box.
    // Words typed while images were read stay; the sent prefix does not.
    const leftover = draft.text.startsWith(message.text) ? draft.text.slice(message.text.length) : draft.text;
    updateChatDraft(draftKey, {
      text: leftover,
      contexts: [],
      elements: [],
      imageCount: 0,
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
      // PromptInput keeps its attachments when submit throws, to send again.
      if (result !== "sent" && images) throw new Error("Message not sent");
    } finally {
      sending.current = false;
      setPending(null);
      // A message that wasn't saved, or may not be, goes back to the composer, before anything typed since.
      if ((result === "blocked" || result === "unknown") && chatDraftEpoch() === epoch) {
        restoreChatDraft(draftKey, { ...draft, text: message.text });
      }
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

  /** Resends the prompt a reply answered, as-is, leaving the composer draft and contexts alone. */
  const resend = async (messageIndex: number, mode?: MessageMode, model?: AgentModelChoice) => {
    const prompt = conversationMessages
      ?.slice(0, messageIndex)
      .findLast((m) => m.role === "user");
    // One send at a time, as in handleSubmit: a double click would start a second paid run.
    if (!prompt || pending || sending.current) return;
    sending.current = true;
    setPending({
      text: prompt.content,
      imageUrls: prompt.imageUrls ?? [],
      elements: prompt.elements,
      userCount,
      waits: isProcessing,
    });
    try {
      await sendMessage(prompt.content, prompt.images, mode, model, prompt.elements);
    } finally {
      sending.current = false;
      setPending(null);
    }
  };

  /**
   * A stuck run's retry (#306): one tier up, on the run's key or the platform,
   * whichever served it, and only when that one offers the model.
   */
  const stuckRetry = (message: Doc<"messages">, messageIndex: number) => {
    const runModel = message.runModel;
    const next = runModel && nextTier(runModel.modelId);
    if (!next) return undefined;
    const key = runModel.keyId && modelKeys?.find((k) => k._id === runModel.keyId);
    const offered = runModel.keyId
      ? Boolean(key && modelIdsFor(key).includes(next.id))
      : platform.models.some((m) => m.id === next.id);
    if (!offered) return undefined;
    const choice = { ...(runModel.keyId ? { keyId: runModel.keyId } : {}), modelId: next.id };
    return {
      ...next,
      onRetry: () => {
        setAgentModel(choice);
        void resend(messageIndex, message.mode, choice);
      },
    };
  };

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

  const addedTo = (replyId: Id<"messages">) => {
    const added = allMessages?.filter(({ steeredInto }) => steeredInto === replyId);
    return added?.length
      ? added.map(({ _id, _creationTime, content, imageUrls, elements }) => ({
          id: _id,
          at: _creationTime,
          node: <UserMessage content={content} imageUrls={imageUrls} elements={elements} skillNames={skillNames} />,
        }))
      : undefined;
  };

  return (
    <>
      <PastConversationsDialog
        projectId={projectId}
        open={pastConversationsOpen}
        onOpenChange={setPastConversationsOpen}
        onSelect={(id) => selectConversation(projectId, id)}
      />
      <CheckpointHistoryDialog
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
      <GoalDialog open={goalOpen} onOpenChange={setGoalOpen} ownKey={Boolean(agentModel.keyId)} onStart={startGoal} />
      <LiveStepsPreload projectId={projectId} />
      <div ref={panelRef} data-testid="chat-panel" className="@container flex flex-col h-full bg-sidebar">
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
        {isEmpty && starters && !pending ? (
          <ChatEmptyState
            starters={starters}
            onSelect={(prompt) => void handleSubmit({ text: prompt, files: [] })}
          >
            {idOfPath.has(BRAND_FILE) && (
              <MakeItMineCard
                idOfPath={idOfPath}
                onDescribe={(prompt) => void handleSubmit({ text: prompt, files: [] })}
              />
            )}
          </ChatEmptyState>
        ) : (
        <Conversation className="flex-1">
          <ConversationContent className="gap-5.5 px-4 pt-5.5 pb-10">
            {conversationMessages?.map((message, messageIndex) =>
              message.role === "user" ? (
                <UserMessage
                  key={message._id}
                  content={message.content}
                  imageUrls={message.imageUrls}
                  elements={message.elements}
                  skillNames={skillNames}
                  // The saved copy of the pending message replaces it in place.
                  animate={Boolean(history && !history.messageIds.has(message._id)) && !pending}
                  onRemember={
                    notes
                      ? () => {
                          setNoteDraft({ text: message.content.trim() });
                          dismissProposal(message._id);
                        }
                      : undefined
                  }
                  onDismissProposal={
                    notes &&
                    messageIndex === conversationMessages.length - 2 &&
                    (conversationMessages[messageIndex + 1].status ?? "completed") === "completed" &&
                    dismissedProposalId !== message._id &&
                    !isNoteProposalDismissed(projectId, message._id) &&
                    looksLikeLastingPreference(message.content, messageIndex > 0) &&
                    !notes.some((note) => note.text === message.content.trim())
                      ? () => dismissProposal(message._id)
                      : undefined
                  }
                />
              ) : (
                <AssistantMessage
                  key={message._id}
                  message={message}
                  added={addedTo(message._id)}
                  isLast={messageIndex === conversationMessages.length - 1}
                  pathOf={pathOf}
                  onOpenFile={handleOpenFile}
                  onRetry={() => void resend(messageIndex, message.mode)}
                  onBuildPlan={async (build) => {
                    setMode("build");
                    return (await sendMessage(build)) === "sent";
                  }}
                  stuckRetry={message.stuck && stuckRetry(message, messageIndex)}
                  onSuggestion={(line) => {
                    const { label, action } = parseSuggestion(line);
                    if (action && runSuggestionAction(action)) return;
                    appendChatDraftText(draftKey, label);
                    requestAnimationFrame(() => panelRef.current?.querySelector("textarea")?.focus());
                  }}
                  onDiagnose={() => {
                    if (!message.stuck) return;
                    setMode("plan");
                    // Added after any draft, not over it, then focused to review and send.
                    appendChatDraftText(draftKey, diagnoseStuckMessage(message.stuck, stuckFilePath(message.stuck, pathOf)));
                    requestAnimationFrame(() => panelRef.current?.querySelector("textarea")?.focus());
                  }}
                  checkpointId={
                    checkpoints && (checkpointByMessage.get(message._id)?._id ?? null)
                  }
                  revertDisabled={isProcessing}
                  onRestore={
                    checkpointByMessage.has(message._id) && !isProcessing
                      ? () => setRestoreTarget(checkpointByMessage.get(message._id)!)
                      : undefined
                  }
                />
              ),
            )}
            {pending && !pending.waits && userCount <= pending.userCount && (
              <UserMessage
                content={pending.text}
                imageUrls={pending.imageUrls}
                elements={pending.elements}
                skillNames={skillNames}
                animate
              />
            )}
          </ConversationContent>
          <ConversationScrollButton
            aria-label="Scroll to bottom"
            className="bottom-3 size-8 border-border bg-background/90 shadow-sm backdrop-blur transition-opacity duration-150 dark:bg-background/90"
          />
        </Conversation>
        )}
        <ProjectNoteDialog projectId={projectId} draft={noteDraft} onDraftChange={setNoteDraft} />
        <ChatComposer
          projectId={projectId}
          conversationId={showingPendingNew ? null : activeConversationId}
          adoptNewDraft={!openingConversation}
          onSubmit={handleSubmit}
          sending={pending !== null}
          running={isProcessing}
          delivery={delivery}
          onDeliveryChange={setDelivery}
          waitingForMessages={waitingForMessages}
          mode={mode}
          onModeChange={setMode}
          swarmEnabled={swarmEnabled}
          model={agentModel}
          onModelChange={setAgentModel}
          acceptsImages={acceptsImages}
          visionSwitch={visionSwitch}
          onSetGoal={isProcessing || waitingForMessages || goal?.status === "active" ? undefined : () => setGoalOpen(true)}
          notices={
            <>
              {/* Sits directly above the composer rather than inside the
                  transcript: the agent is blocked waiting on this answer, and the
                  message list can be scrolled away from the bottom, which would
                  hide the prompt exactly when it matters. */}
              <ApprovalPrompt projectId={projectId} />
              {/* Runs on the user's own key don't use credits. */}
              {(!agentModel.keyId || processingMessage?.creditAdmission?.swarm) && (
                <LowCreditsNotice modelId={agentModel.modelId} swarmMode={mode === "swarm"} continuingSwarm={processingMessage?.creditAdmission?.swarm === true} />
              )}
              <FreeLimitsNote />
            </>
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
          {/* Its own button, not the form's submit, so Enter never stops a run (#257). */}
          {isProcessing && (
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
          )}
          {/* Once it ended, until the user dismisses it or writes something new. */}
          {goal && goal._id !== dismissedGoal && (goal.status === "active" ||
            !conversationMessages?.some(({ role, _creationTime }) => role === "user" && _creationTime > goal.updatedAt)) && (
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
            running={projectRunning}
            elsewhere={projectRunning && !isProcessing}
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
      </div>
    </>
  );
};
