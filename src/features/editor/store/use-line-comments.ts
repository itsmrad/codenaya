import { z } from "zod";
import { create } from "zustand";

import {
  LINE_COMMENTS_KEY,
  onClearChatDrafts,
} from "@/features/conversations/store/clear-chat-drafts";

import { type LineComment, MAX_LINE_COMMENTS } from "../line-comments";

/**
 * The comments not sent yet, for every project, saved in this browser like
 * chat drafts are, so they survive a reload and go away on sign-out.
 */

const storedSchema = z.array(
  z.object({
    id: z.string(),
    projectId: z.string(),
    path: z.string(),
    startLine: z.number().int().positive(),
    endLine: z.number().int().positive(),
    quote: z.string(),
    text: z.string(),
  }),
);

const load = (): LineComment[] => {
  try {
    return storedSchema.parse(JSON.parse(localStorage.getItem(LINE_COMMENTS_KEY) ?? "[]"));
  } catch {
    // No storage (the server, a blocked browser) or a damaged copy.
    return [];
  }
};

interface LineCommentsStore {
  comments: LineComment[];
  /** False, adding nothing, when the project already has the most comments. */
  add: (comment: Omit<LineComment, "id">) => boolean;
  remove: (ids: string[]) => void;
}

export const useLineCommentsStore = create<LineCommentsStore>()((set, get) => {
  const save = (comments: LineComment[]) => {
    set({ comments });
    try {
      localStorage.setItem(LINE_COMMENTS_KEY, JSON.stringify(comments));
    } catch {
      // Storage is full or blocked: the comments still work until the page closes.
    }
  };
  return {
    comments: load(),
    add: (comment) => {
      const { comments } = get();
      if (comments.filter(({ projectId }) => projectId === comment.projectId).length >= MAX_LINE_COMMENTS) return false;
      save([...comments, { ...comment, id: crypto.randomUUID() }]);
      return true;
    },
    remove: (ids) => save(get().comments.filter(({ id }) => !ids.includes(id))),
  };
});

const reload = () => useLineCommentsStore.setState({ comments: load() });

onClearChatDrafts(reload);
if (typeof window !== "undefined") {
  // Another tab changed them, or cleared the storage (a null key).
  window.addEventListener("storage", ({ key }) => {
    if (key === null || key === LINE_COMMENTS_KEY) reload();
  });
}
