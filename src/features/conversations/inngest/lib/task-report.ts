import type { FunctionReturnType } from "convex/server";

import type { api } from "../../../../../convex/_generated/api";

/** How a task ended, whoever tells it: its row (`helperReports.read`), or the result of an awaited worker. */
type StoredEnd = FunctionReturnType<typeof api.helperReports.read>["reports"][number];
/** Without what only a helper that the main agent can write to has. */
export type TaskEnd = Omit<StoredEnd, "stoppedByAgent" | "unreadNotes"> & Partial<StoredEnd>;

const LEAVE_STOPPED = "Do NOT build or finish that part yourself. Only keep the app building without it: remove or stub imports, routes and links to files that don't exist.";

/** One task's section of the news, for the orchestrator to integrate. */
export const taskReport = ({ taskId, title, ownedPaths, status, summary, writtenPaths, selfCheck, stoppedWorkers, stoppedByAgent, unreadNotes = [] }: TaskEnd) => {
  const head = `## ${taskId}: ${title}`;
  const files = `Files written: ${writtenPaths.join(", ") || "none"}`;
  if (stoppedByAgent) return `${head} (stopped by you)\n${files}\nIts files are free now: ${ownedPaths.join(", ")}. Keep the app building without what is missing, or write it yourself if the user still wants it.`;
  if (status === "stopped") return `${head} (stopped by the user)\n${files}\nThe user stopped this helper. ${LEAVE_STOPPED}`;
  const leave = stoppedWorkers.length ? `\nThe user stopped its helpers for: ${stoppedWorkers.join(", ")}. ${LEAVE_STOPPED}` : "";
  const unread = unreadNotes.length ? `\nIt ended before it read what you wrote to it, so do this yourself:\n${unreadNotes.map((note) => `- ${note}`).join("\n")}` : "";
  if (status === "error") return `${head} (failed)\n${summary}\nFinish it yourself; it owned ${ownedPaths.join(", ")}.${leave}${unread}`;
  const check = selfCheck ? `\nSelf-check (its files only, not the build): ${selfCheck}` : "";
  const finish = status === "unfinished" ? `\nFinish the rest yourself; it owned ${ownedPaths.join(", ")}.` : "";
  return `${head} (${status})\n${files}${check}\n${summary}${finish}${leave}${unread}`;
};
