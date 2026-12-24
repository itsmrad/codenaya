"use client";

import { useEffect, useSyncExternalStore } from "react";
import { useQueries } from "convex/react";

import { useRunState } from "@/features/conversations/hooks/use-conversations";
import { useExpiryClock } from "@/features/integrations/hooks/use-expiry-clock";
import { useWaitingQuestions } from "@/features/integrations/hooks/use-run-questions";
import type { WaitingApproval, WaitingRow } from "@/features/integrations/needs-you";

import { api } from "../../../../convex/_generated/api";
import type { Doc, Id } from "../../../../convex/_generated/dataModel";
import type { ProjectCardStatus } from "../utils/project-status";

/** What the dashboard marks on a card beyond its status: a waiting question, and a run its owner hasn't seen. */

const SEEN_KEY = "codenaya:projects-seen";

/** Kept in this browser: `since` is when it began keeping track, `at` when each project was last on screen. */
interface Seen {
  since: number;
  at: Record<string, number>;
}

const readRaw = () => {
  try {
    return localStorage.getItem(SEEN_KEY);
  } catch {
    return null;
  }
};

const parse = (raw: string | null): Seen | null => {
  try {
    const stored = JSON.parse(raw ?? "null") as Partial<Seen> | null;
    return typeof stored?.since === "number" ? { since: stored.since, at: stored.at ?? {} } : null;
  } catch {
    return null;
  }
};

/** Records that the project is on screen now; without one, only starts the record. */
const record = (projectId?: string) => {
  const stored = parse(readRaw());
  if (stored && !projectId) return;
  // shortcut: this clock is compared with the server's finish time, so a badly
  // set one marks wrongly; keep a server-side "last opened" if that shows up.
  const now = Date.now();
  const seen = stored ?? { since: now, at: {} };
  if (projectId) seen.at[projectId] = now;
  try {
    localStorage.setItem(SEEN_KEY, JSON.stringify(seen));
  } catch {
    // Storage is off: nothing is marked new.
  }
};

/** Another tab opening a project clears its mark here. */
const subscribe = (listener: () => void) => {
  window.addEventListener("storage", listener);
  return () => window.removeEventListener("storage", listener);
};

/** For the project page: what finishes while it is on screen counts as seen. */
export const useMarkProjectSeen = (projectId: Id<"projects">) => {
  // The project view's own subscription. A run that ends on screen records again,
  // so another window's dashboard doesn't call it new.
  const running = useRunState(projectId)?.isRunning;
  useEffect(() => {
    const visible = () => document.visibilityState === "visible";
    // Both ways: going hidden has seen everything up to now, coming back sees the rest.
    const onChange = () => record(projectId);
    if (visible()) record(projectId);
    document.addEventListener("visibilitychange", onChange);
    return () => {
      document.removeEventListener("visibilitychange", onChange);
      // Closing a hidden tab must not count what finished while it was hidden.
      if (visible()) record(projectId);
    };
  }, [projectId, running]);
};

// One object for good: a new one each render makes `useQueries` loop.
const QUERIES = { waiting: { query: api.integrations.listOwnPendingApprovals, args: {} } };

/** One lookup for the whole grid, so the cards add no queries of their own. */
export const useProjectMarks = () => {
  // The same subscription "Needs you" holds on every page. `useQueries` returns
  // a failure instead of throwing it: a mark is not worth the dashboard.
  const result = useQueries(QUERIES).waiting;
  const approvals = Array.isArray(result) ? (result as WaitingApproval[]) : [];
  const rows: WaitingRow[] = [...approvals, ...useWaitingQuestions()];
  const now = useExpiryClock(rows.length > 0);
  const waiting = new Set<string>(rows.filter((row) => row.expiresAt > now).map((row) => row.projectId));
  const seen = parse(useSyncExternalStore(subscribe, readRaw, () => null));
  useEffect(() => record(), []);

  return ({ _id, lastRun, runFinishedAt }: Pick<Doc<"projects">, "_id"> & ProjectCardStatus) => ({
    needsYou: waiting.has(_id),
    finishedUnseen:
      (lastRun === "done" || lastRun === "failed") &&
      seen !== null &&
      (runFinishedAt ?? 0) > Math.max(seen.since, seen.at[_id] ?? 0),
  });
};
