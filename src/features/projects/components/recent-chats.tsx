"use client";

import Link from "next/link";
import { useQueries } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { formatDistanceToNowStrict } from "date-fns";

import { orderRecentChats, recentChatStatus } from "@/features/conversations/recent-chats";
import { useExpiryClock } from "@/features/integrations/hooks/use-expiry-clock";

import { api } from "../../../../convex/_generated/api";
import { Mark } from "./project-card";

type RecentChat = FunctionReturnType<typeof api.conversations.listRecent>[number];

// One object for good: a new one each render makes `useQueries` loop.
const QUERIES = { recent: { query: api.conversations.listRecent, args: {} } };

const MARKS = {
  needsYou: <Mark glyph="needsYou" color="font-medium text-foreground">Needs you</Mark>,
  paused: <Mark glyph="needsYou" color="font-medium text-foreground">Queue paused</Mark>,
  running: <Mark glyph="running" color="text-brand-text">Running</Mark>,
  idle: null,
};

/** The last chats of all projects, those that need the user first. Not there when there is nothing to choose from. */
export const RecentChats = () => {
  // `useQueries` returns a failure instead of throwing it: this list is not worth the dashboard.
  const result = useQueries(QUERIES).recent;
  const chats = Array.isArray(result) ? (result as RecentChat[]) : [];
  const now = useExpiryClock(chats.some((chat) => chat.approvalExpiresAt !== undefined));
  const rows = orderRecentChats(chats, now).map((chat) => ({ ...chat, status: recentChatStatus(chat, now) }));
  if (rows.length < 2 && !rows.some(({ status }) => status === "needsYou" || status === "paused")) return null;

  return (
    <section aria-labelledby="recent-chats" className="mt-12">
      <h3 id="recent-chats" className="font-semibold tracking-[-0.01em]">Recent chats</h3>
      <ul className="mt-2 divide-y divide-border">
        {rows.map(({ conversationId, projectId, title, projectName, updatedAt, status }) => (
          <li key={conversationId}>
            <Link
              href={`/projects/${projectId}?chat=${conversationId}`}
              className="group flex min-h-12 min-w-0 flex-col justify-center gap-x-6 gap-y-0.5 rounded-lg py-2.5 outline-none focus-visible:ring-2 focus-visible:ring-ring sm:flex-row sm:items-center sm:justify-start"
            >
              <span className="truncate font-medium text-foreground underline-offset-4 group-hover:underline sm:flex-1">{title}</span>
              <span className="flex min-w-0 items-center gap-x-3 text-[13px] text-muted-foreground sm:max-w-3/5">
                {MARKS[status]}
                <span className="truncate">{projectName}</span>
                <span className="shrink-0">{formatDistanceToNowStrict(updatedAt, { addSuffix: true })}</span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
};
