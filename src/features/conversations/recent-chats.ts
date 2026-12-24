/** The dashboard's "Recent chats". Pure: the query picks with it, the page orders again as questions expire. */

export interface RecentChatState {
  updatedAt: number;
  running: boolean;
  /** A message in it waits for the owner after a run that didn't go well (ADR 0020). */
  paused: boolean;
  /** Its run waits for the owner's answer until then. */
  approvalExpiresAt?: number;
}

/** Most chats listed. */
export const MAX_RECENT_CHATS = 6;

export type RecentChatStatus = "needsYou" | "paused" | "running" | "idle";

export const recentChatStatus = (chat: RecentChatState, now: number): RecentChatStatus => {
  if ((chat.approvalExpiresAt ?? 0) > now) return "needsYou";
  if (chat.paused) return "paused";
  return chat.running ? "running" : "idle";
};

const RANK: Record<RecentChatStatus, number> = { needsYou: 0, paused: 1, running: 2, idle: 3 };

/** Those that need the owner first, then running ones, each newest first. */
export const orderRecentChats = <T extends RecentChatState>(chats: T[], now: number): T[] =>
  [...chats].sort(
    (a, b) => RANK[recentChatStatus(a, now)] - RANK[recentChatStatus(b, now)] || b.updatedAt - a.updatedAt,
  );
