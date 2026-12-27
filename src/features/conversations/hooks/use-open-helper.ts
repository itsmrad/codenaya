import { useCallback, useEffect, useSyncExternalStore } from "react";

import type { Doc, Id } from "../../../../convex/_generated/dataModel";
import { useChatStore } from "../store/use-chat-store";
import { helperPath, type SwarmTask } from "../swarm-status";
import { useAgentTasks } from "./use-agent-tasks";

/** Which helper's window is open in the chat: `?helper=<message>.<task>`, so the browser's Back closes it and a reload keeps it. */
const PARAM = "helper";
const CHANGED = "helper-changed";

/** The helper's row id, or null for the chat itself. */
type Shown = { messageId: Id<"messages">; id: Id<"agentTasks"> } | null;

const addressOf = (shown: Shown) => {
  const url = new URL(window.location.href);
  if (shown) url.searchParams.set(PARAM, `${shown.messageId}.${shown.id}`);
  else url.searchParams.delete(PARAM);
  return url;
};

const shownNow = () => new URL(window.location.href).searchParams.get(PARAM) ?? "";

/**
 * Follows the address itself, not `useSearchParams`: after a reload the router
 * asks the server for each page of the history, and a second Back during that
 * left it on the page before.
 */
const subscribe = (onChange: () => void) => {
  window.addEventListener("popstate", onChange);
  window.addEventListener(CHANGED, onChange);
  return () => {
    window.removeEventListener("popstate", onChange);
    window.removeEventListener(CHANGED, onChange);
  };
};

const replaceWith = (shown: Shown) => {
  window.history.replaceState(null, "", addressOf(shown));
  window.dispatchEvent(new Event(CHANGED));
};

export const openHelper = (messageId: Id<"messages">, id: Id<"agentTasks">) => {
  window.history.pushState({ helperFrom: shownNow() }, "", addressOf({ messageId, id }));
  window.dispatchEvent(new Event(CHANGED));
};

/** To the chat, whatever is open. */
export const closeHelper = () => {
  if (shownNow()) replaceWith(null);
};

/** To `parent`: back in the browser's history when that is where the user came from. */
const returnTo = (parent: Shown) => {
  const from = (window.history.state as { helperFrom?: string } | null)?.helperFrom;
  if (from === (parent ? `${parent.messageId}.${parent.id}` : "")) window.history.back();
  else replaceWith(parent);
};

export interface OpenHelper {
  message: Doc<"messages">;
  tasks: SwarmTask[];
  /** The open helper, last, after its lead when it has one. */
  path: SwarmTask[];
  back: () => void;
}

/** The helper that is open over these messages, or null. One that is not in them, or gone, is left. */
export const useOpenHelper = (messages: Doc<"messages">[] | undefined): OpenHelper | null => {
  const shown = useSyncExternalStore(subscribe, shownNow, () => "");
  const [messageId, id] = shown.split(".");
  const message = shown ? messages?.find((candidate) => candidate._id === messageId && candidate.mode === "swarm") : undefined;
  const tasks = useAgentTasks(message?._id ?? null);
  const path = message && tasks ? helperPath(tasks, id) : [];
  const gone = Boolean(shown && messages && (!message || (tasks && path.length === 0)));

  useEffect(() => {
    if (gone) closeHelper();
  }, [gone]);
  // Picking a chat, also the open one again, or a message in it, means the chat itself.
  useEffect(
    () => useChatStore.subscribe((state, before) => {
      if (state.selectedConversations !== before.selectedConversations) closeHelper();
    }),
    [],
  );

  const parent = path.at(-2)?._id;
  const back = useCallback(
    () => returnTo(message && parent ? { messageId: message._id, id: parent } : null),
    [message, parent],
  );
  return message && tasks && path.length > 0 ? { message, tasks, path, back } : null;
};
