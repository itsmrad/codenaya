import type { Doc } from "../../../convex/_generated/dataModel";

/** Pinned chats first, the last one pinned on top; the others keep their order. Only for lists: the newest chat still opens by default. */
export const pinnedFirst = <Chat extends Pick<Doc<"conversations">, "pinnedAt">>(chats: Chat[]) =>
  chats.toSorted((a, b) => (b.pinnedAt ?? 0) - (a.pinnedAt ?? 0));
