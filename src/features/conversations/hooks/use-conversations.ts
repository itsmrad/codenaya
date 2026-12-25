import { useEffect, useState } from "react";
import { useMutation, useQuery } from "convex/react";

import { api } from "../../../../convex/_generated/api";
import { Doc, Id } from "../../../../convex/_generated/dataModel";
import { withLiveSteps } from "../agent-steps";

export const useConversation = (id: Id<"conversations"> | null) => {
  return useQuery(api.conversations.getById, id ? { id } : "skip");
};

export const useMessages = (conversationId: Id<"conversations"> | null) => {
  return useQuery(
    api.conversations.getMessages,
    conversationId ? { conversationId } : "skip"
  );
};

/** A message as the chat reads it, with its images' URLs. */
export type ChatMessage = NonNullable<ReturnType<typeof useMessages>>[number];

export const useConversations = (projectId: Id<"projects">) => {
  return useQuery(api.conversations.getByProject, { projectId });
};

/** A search starts this long after the last key, and from this many characters. */
const SEARCH_DELAY_MS = 250;
const MIN_SEARCH_LENGTH = 2;

/** Messages of the project's chats that hold the text: null while it is too short, undefined while they load. */
export const useMessageSearch = (projectId: Id<"projects">, text: string) => {
  const wanted = text.trim();
  const [search, setSearch] = useState(wanted);
  useEffect(() => {
    const timer = setTimeout(() => setSearch(wanted), SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [wanted]);
  const active = wanted.length >= MIN_SEARCH_LENGTH;
  const hits = useQuery(
    api.conversations.searchMessages,
    active && search === wanted ? { projectId, text: search } : "skip",
  );
  return active ? hits : null;
};

export const useCreateConversation = () => {
  return useMutation(api.conversations.create);
};

/** The user's own chats that are put away, the last one first. */
export const useArchivedConversations = (projectId: Id<"projects">) => {
  return useQuery(api.conversations.listArchived, { projectId });
};

/** Renames, pins, puts away and deletes chats. Each throws the server's reason when it refuses. */
export const useManageConversations = () => ({
  rename: useMutation(api.conversations.rename),
  setPinned: useMutation(api.conversations.setPinned),
  setArchived: useMutation(api.conversations.setArchived),
  removeMany: useMutation(api.conversations.removeMany),
});

/** The project's run with its live steps, or the answer beside it that `messageId` names: re-renders on every step. */
export const useActiveRun = (projectId: Id<"projects"> | null, messageId?: Id<"messages">) => {
  return useQuery(api.conversations.getActiveRun, projectId ? { projectId, ...(messageId ? { messageId } : {}) } : "skip");
};

/** Whether a run is going, without its steps: re-renders only when one starts or ends. */
export const useRunState = (projectId: Id<"projects">) => {
  return useQuery(api.conversations.getRunState, { projectId });
};

/**
 * The message with its live steps while it runs; undefined until they load.
 * One transaction moves the steps to the message, so the end shows no gap.
 */
export const useLiveReply = (message: Doc<"messages"> | undefined) => {
  const running = message?.status === "processing";
  const run = useActiveRun(running ? message.projectId : null, message?.aside ? message._id : undefined);
  return running && run === undefined ? undefined : message && withLiveSteps(message, run);
};

/** The text a running reply is writing: null when there is none, undefined while it loads. Re-renders on every write. */
export const useLiveText = (reply: { projectId: Id<"projects">; messageId: Id<"messages"> } | null) => {
  return useQuery(api.liveText.get, reply ?? "skip");
};
