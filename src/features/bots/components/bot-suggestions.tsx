"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { useCreateConversation } from "@/features/conversations/hooks/use-conversations";
import { DEFAULT_CONVERSATION_TITLE } from "@/features/conversations/constants";
import { appendChatDraftText, chatDraftKey } from "@/features/conversations/store/chat-drafts";
import { useChatStore } from "@/features/conversations/store/use-chat-store";
import { convexErrorMessage } from "@/lib/convex-error";

import { useCloseSuggestion } from "../hooks/use-bots";
import { focusHeadingFrom } from "./bot-look";
import type { BotView } from "./bot-row";

/** What a bot suggests to do next. Nothing starts here: the owner takes one to a chat, where it can still be changed, or puts it away. */
export const BotSuggestions = ({ bot }: { bot: BotView }) => {
  const router = useRouter();
  const createConversation = useCreateConversation();
  const closeSuggestion = useCloseSuggestion();
  const [busy, setBusy] = useState(false);
  const open = bot.suggestions?.filter(({ closed }) => !closed) ?? [];
  if (open.length === 0) return null;

  const run = async (work: () => Promise<void>, failure: string) => {
    if (busy) return;
    setBusy(true);
    try {
      await work();
    } catch (error) {
      toast.error(convexErrorMessage(error, failure));
    }
    setBusy(false);
  };
  const take = (text: string) => run(async () => {
    const { projectId } = bot;
    const conversationId = await createConversation({ projectId, title: DEFAULT_CONVERSATION_TITLE });
    appendChatDraftText(chatDraftKey(projectId, conversationId), text);
    useChatStore.getState().selectConversation(projectId, conversationId);
    // The text is in the chat already: a suggestion that stays in the list does no harm.
    await closeSuggestion({ botId: bot._id, text }).catch(() => {});
    router.push(`/projects/${projectId}`);
  }, "Unable to open a chat");
  const dismiss = (text: string, line: Element | null) => run(async () => {
    await closeSuggestion({ botId: bot._id, text });
    focusHeadingFrom(line);
  }, "Unable to dismiss the suggestion");

  return (
    <section aria-label={`Suggestions of ${bot.name}`} className="basis-full rounded-md border bg-well">
      <h4 className="border-b px-3 py-2 text-xs font-medium text-muted-foreground">Suggestions</h4>
      <ul className="divide-y">
        {open.map(({ text }) => (
          <li key={text} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2.5">
            <p className="min-w-0 flex-1 basis-60 text-sm wrap-anywhere whitespace-pre-wrap">{text}</p>
            <div className="flex gap-1">
              <Button variant="outline" size="sm" aria-disabled={busy} aria-label={`Use in a chat: ${text}`} className="aria-disabled:opacity-50" onClick={() => void take(text)}>
                Use in a chat
              </Button>
              <Button
                variant="ghost" size="sm" aria-disabled={busy} aria-label={`Dismiss: ${text}`} className="aria-disabled:opacity-50"
                onClick={(event) => void dismiss(text, event.currentTarget.closest("li"))}
              >
                Dismiss
              </Button>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
};
