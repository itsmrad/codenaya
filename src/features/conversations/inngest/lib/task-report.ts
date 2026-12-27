import type { FunctionReturnType } from "convex/server";

import type { api } from "../../../../../convex/_generated/api";

/** How a task ended, whoever tells it: its row (`helperReports.read`), or the result of an awaited worker. */
export type TaskEnd = FunctionReturnType<typeof api.helperReports.read>["reports"][number];

const LEAVE_STOPPED = "Do NOT build or finish that part yourself. Only keep the app building without it: remove or stub imports, routes and links to files that don't exist.";

/** One task's section of the news, for the orchestrator to integrate. */
export const taskReport = ({ taskId, title, ownedPaths, status, summary, writtenPaths, selfCheck, stoppedWorkers }: TaskEnd) => {
  const head = `## ${taskId}: ${title}`;
  const files = `Files written: ${writtenPaths.join(", ") || "none"}`;
  if (status === "stopped") return `${head} (stopped by the user)\n${files}\nThe user stopped this helper. ${LEAVE_STOPPED}`;
  const leave = stoppedWorkers.length ? `\nThe user stopped its helpers for: ${stoppedWorkers.join(", ")}. ${LEAVE_STOPPED}` : "";
  if (status === "error") return `${head} (failed)\n${summary}\nFinish it yourself; it owned ${ownedPaths.join(", ")}.${leave}`;
  const check = selfCheck ? `\nSelf-check (its files only, not the build): ${selfCheck}` : "";
  const finish = status === "unfinished" ? `\nFinish the rest yourself; it owned ${ownedPaths.join(", ")}.` : "";
  return `${head} (${status})\n${files}${check}\n${summary}${finish}${leave}`;
};
