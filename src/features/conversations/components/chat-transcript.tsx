import dynamic from "next/dynamic";
import { type ReactElement, type ReactNode, type RefObject, useState } from "react";

import {
  Conversation,
  ConversationContent,
} from "@/components/ai-elements/conversation";
import { useCommandPalette } from "@/lib/command-palette";
import { useProjectIntegrations } from "@/features/integrations/components/project-integrations-context";
import { type NoteDraft, ProjectNoteDialog } from "@/features/projects/components/project-notes";
import { useProjectNotes } from "@/features/projects/hooks/use-project-notes";
import { looksLikeLastingPreference } from "@/features/projects/notes";
import {
  dismissNoteProposal,
  isNoteProposalDismissed,
} from "@/features/projects/utils/note-proposals";
import { useEnabledSkillNames } from "@/features/skills/components/skill-slash-menu";

import type { Id } from "../../../../convex/_generated/dataModel";
import { stuckFilePath } from "../agent-steps";
import { splitAttached } from "../attached-documents";
import type { Checkpoint } from "../hooks/use-checkpoints";
import { type ChatMessage, useConversation, useMessages } from "../hooks/use-conversations";
import type { useResend } from "../hooks/use-resend";
import { diagnoseStuckMessage } from "../plan-mode";
import type { SelectedElement } from "../selected-elements";
import { appendChatDraftText } from "../store/chat-drafts";
import { MAX_REPLACED_MESSAGES } from "../rerun";
import { parseSuggestion, type SuggestionAction } from "../suggestions";
import { openModelPicker } from "./agent-model-select";
import { MemoryDivider } from "./chat-memory";
import { AssistantMessage, UserMessage } from "./chat-message";
import { TranscriptTools } from "./transcript-tools";

// Its own chunk, for the first load budget: it shows nothing until text is selected.
const QuoteSelection = dynamic(() => import("./quote-selection").then((mod) => mod.QuoteSelection), { ssr: false });

/** A message being sent, shown until its saved copy arrives. */
export interface PendingMessage {
  text: string;
  imageUrls: string[];
  elements?: SelectedElement[];
  userCount: number;
  /** Sent during a run or an import: it shows in the queue, not in the chat. */
  waits?: boolean;
}

interface ChatTranscriptProps {
  projectId: Id<"projects">;
  conversationId: Id<"conversations"> | null;
  panelRef: RefObject<HTMLDivElement | null>;
  draftKey: string;
  /** Requests and replies in turn, without those sent into a run. */
  messages: ChatMessage[] | undefined;
  /** The messages already there when the chat opened, which don't animate in. */
  history: ReadonlySet<string> | undefined;
  pending: PendingMessage | null;
  userCount: number;
  /** Shown instead of the messages while the chat has none. */
  emptyState: ReactNode;
  running: boolean;
  /** Something runs in the project or is about to, so an ended run can't be continued now. */
  busy: boolean;
  /** A bot's chat: read-only, so nothing here may send, fill the composer or save a note. */
  botChat: boolean;
  /** By message; undefined while they load. */
  checkpoints: ReadonlyMap<Checkpoint["messageId"], Checkpoint> | undefined;
  onRestore: (checkpoint: Checkpoint) => void;
  onOpenHistory: () => void;
  pathOf: (fileId: string) => string | undefined;
  onOpenFile: (path: string) => void;
  resend: ReturnType<typeof useResend>;
  /** Opens a request to run it again in place. Unset while nothing can be put back. */
  onRerun?: (requestId: Id<"messages">) => void;
  /** Unset in a lead chat, which builds nothing itself. */
  onBuildPlan?: (message: string) => Promise<boolean>;
  onPlanMode: () => void;
  /** A helper's window covers the chat. */
  covered: boolean;
}

/** The chat's messages, and the note one of them can become. */
export const ChatTranscript = ({
  projectId,
  conversationId,
  panelRef,
  draftKey,
  messages,
  history,
  pending,
  userCount,
  emptyState,
  running,
  busy,
  botChat,
  checkpoints,
  onRestore,
  onOpenHistory,
  pathOf,
  onOpenFile,
  resend,
  onRerun,
  onBuildPlan,
  onPlanMode,
  covered,
}: ChatTranscriptProps) => {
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
  const skillNames = useEnabledSkillNames(projectId);
  // null: an older backend without notes, so the actions stay hidden (#630).
  const notes = useProjectNotes(projectId);
  const [noteDraft, setNoteDraft] = useState<NoteDraft | null>(null);
  const [dismissedProposalId, setDismissedProposalId] = useState<string | null>(null);
  const dismissProposal = (messageId: string) => {
    dismissNoteProposal(projectId, messageId);
    setDismissedProposalId(messageId);
  };

  // Questions asked beside a run stand under its reply, which stays the latest one of the work (ADR 0024).
  const lastReplyId = messages?.findLast(({ role, aside }) => role === "assistant" && !aside)?._id;

  const allMessages = useMessages(conversationId);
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

  /** Opens the request at `index`, unless too much came after it. */
  const rerunAt = (index: number) => {
    const request = messages?.[index];
    return onRerun && request?.role === "user" && !request.aside && messages!.length - index <= MAX_REPLACED_MESSAGES
      ? () => onRerun(request._id)
      : undefined;
  };

  const contextStartsAt = useConversation(conversationId)?.contextStartsAt;
  const isForgotten = ({ _creationTime }: ChatMessage) => contextStartsAt !== undefined && _creationTime < contextStartsAt;
  /** Puts the line where the agent's memory was cleared between the messages, or after all of them. */
  const withMemoryLine = (nodes: ReactElement[] | undefined) => {
    if (!nodes || !messages || !conversationId || contextStartsAt === undefined) return nodes;
    const after = messages.findIndex(({ _creationTime }) => _creationTime >= contextStartsAt);
    const at = after === -1 ? nodes.length : after;
    return [
      ...nodes.slice(0, at),
      <MemoryDivider key="memory-cleared" conversationId={conversationId} disabled={running} />,
      ...nodes.slice(at),
    ];
  };

  return (
    <>
      {emptyState || (
        <Conversation className="flex flex-1 flex-col">
          <ConversationContent className="gap-5.5 px-4 pt-5.5 pb-4">
            {withMemoryLine(messages?.map((message, messageIndex) =>
              message.role === "user" ? (
                <UserMessage
                  key={message._id}
                  messageId={message._id}
                  content={message.content}
                  imageUrls={message.imageUrls}
                  elements={message.elements}
                  skillNames={skillNames}
                  // The saved copy of the pending message replaces it in place.
                  animate={Boolean(history && !history.has(message._id)) && !pending}
                  onRemember={
                    notes && !botChat
                      ? () => {
                          setNoteDraft({ text: splitAttached(message.content).words.trim() });
                          dismissProposal(message._id);
                        }
                      : undefined
                  }
                  onEdit={rerunAt(messageIndex)}
                  onDismissProposal={
                    notes &&
                    messageIndex === messages.length - 2 &&
                    (messages[messageIndex + 1].status ?? "completed") === "completed" &&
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
                  isLast={messageIndex === messages.length - 1 || message._id === lastReplyId}
                  pathOf={pathOf}
                  onOpenFile={onOpenFile}
                  {...(botChat ? {} : {
                    onRetry: () => resend.onRetry(message, isForgotten(message)),
                    onContinue: () => resend.onContinue(message),
                    continueDisabled: busy,
                    credits: resend.creditsFor(message),
                    forgotten: isForgotten(message),
                    onRerun: rerunAt(messageIndex - 1),
                    onPickModel: () => openModelPicker(panelRef.current),
                    onBuildPlan,
                    stuckRetry: message.stuck && resend.stuckRetry(message, isForgotten(message)),
                    onSuggestion: (line: string) => {
                      const { label, action } = parseSuggestion(line);
                      if (action && runSuggestionAction(action)) return;
                      appendChatDraftText(draftKey, label);
                      requestAnimationFrame(() => panelRef.current?.querySelector("textarea")?.focus());
                    },
                    onDiagnose: () => {
                      if (!message.stuck) return;
                      onPlanMode();
                      // Added after any draft, not over it, then focused to review and send.
                      appendChatDraftText(draftKey, diagnoseStuckMessage(message.stuck, stuckFilePath(message.stuck, pathOf)));
                      requestAnimationFrame(() => panelRef.current?.querySelector("textarea")?.focus());
                    },
                  })}
                  checkpointId={
                    checkpoints && (checkpoints.get(message._id)?._id ?? null)
                  }
                  version={checkpoints?.get(message._id)?.version}
                  onOpenHistory={onOpenHistory}
                  revertDisabled={running}
                  onRestore={
                    checkpoints?.has(message._id) && !running
                      ? () => onRestore(checkpoints.get(message._id)!)
                      : undefined
                  }
                />
              ),
            ))}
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
          <TranscriptTools key={conversationId} conversationId={conversationId} messages={messages} panelRef={panelRef} active={!covered} />
        </Conversation>
      )}
      {!botChat && <QuoteSelection panelRef={panelRef} draftKey={draftKey} />}
      <ProjectNoteDialog projectId={projectId} draft={noteDraft} onDraftChange={setNoteDraft} />
    </>
  );
};
