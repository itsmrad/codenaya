import type { FunctionReturnType } from "convex/server";

import { getAppError } from "@/lib/convex-error";

import type { api } from "../../../convex/_generated/api";

/** The rules behind the "Needs you" list. */

type ListedApproval = FunctionReturnType<typeof api.integrations.listOwnPendingApprovals>[number];
/** The name is missing while the web app is deployed ahead of Convex. */
export type WaitingApproval = Omit<ListedApproval, "providerName"> & Partial<Pick<ListedApproval, "providerName">>;
/** A question of the agent's own, as `runQuestions.listOwnPending` returns it. */
export type WaitingQuestion = FunctionReturnType<typeof api.runQuestions.listOwnPending>[number];
/** Anything a run waits for its owner with. */
export type WaitingRow = WaitingApproval | WaitingQuestion;
export type ApprovalDecision = "approved" | "denied";
export type Outcome = ApprovalDecision | "answered" | "expired" | "elsewhere";
export type NeedsYouItem = { row: WaitingRow; closed?: "Answered" | "Expired"; note?: string };

/** Most question ids remembered in this browser, so a reload tells nobody twice. */
const MAX_SEEN = 200;

const NOTES: Record<Outcome, string> = {
  approved: "You approved it. The agent will run it now.",
  denied: "You denied it. Nothing ran.",
  answered: "The agent has your answer.",
  expired: "The agent stopped waiting. Nothing ran.",
  elsewhere: "No longer waiting.",
};

export const isQuestion = (row: WaitingRow): row is WaitingQuestion => "question" in row;

export const providerName = (row: WaitingApproval) => row.providerName ?? row.providerId;

/** Which of these questions the chat on this page is showing right now. */
export const shownInChat = (rows: WaitingRow[]) =>
  new Set<string>(
    rows
      .filter((row) => {
        const prompt = document.querySelector(`[data-approval-prompt="${row._id}"]`);
        // A closed chat panel keeps its content, squeezed to no width. Not
        // checkVisibility(): missing or partial in browsers we still serve.
        return (
          prompt &&
          getComputedStyle(prompt).visibility === "visible" &&
          prompt.getBoundingClientRect().width > 100
        );
      })
      .map((row) => row._id),
  );

/**
 * What the list shows. `held` is what an open list has shown: it keeps its order
 * and its rows, and newcomers go below, so no card moves under the pointer.
 * `offChat` is what was looked for in the chat and not found there.
 */
export function needsYouItems(
  rows: WaitingRow[],
  {
    held,
    outcomes,
    offChat,
    now,
  }: {
    held: WaitingRow[];
    outcomes: Record<string, Outcome>;
    offChat: ReadonlySet<string>;
    now: number;
  },
): NeedsYouItem[] {
  const live = new Set<string>(rows.map((row) => row._id));
  const kept = new Set<string>(held.map((row) => row._id));
  const added = rows
    .filter((row) => !kept.has(row._id) && offChat.has(row._id))
    .sort((a, b) => a.expiresAt - b.expiresAt);
  return [...held, ...added].map((row) => {
    const outcome =
      outcomes[row._id] ?? (row.expiresAt <= now ? "expired" : live.has(row._id) ? undefined : "elsewhere");
    if (!outcome) return { row };
    if (outcome !== "expired") return { row, closed: "Answered", note: NOTES[outcome] };
    // After a question the agent may have gone on by itself, so this doesn't say that nothing ran.
    return { row, closed: "Expired", note: isQuestion(row) ? "The agent stopped waiting." : NOTES.expired };
  });
}

/**
 * Remembers a held question that stopped waiting before its deadline, so the
 * deadline can't later call it expired ("nothing ran") when someone approved it.
 * Returns `outcomes` itself when there is nothing to add.
 */
export function latchElsewhere(
  outcomes: Record<string, Outcome>,
  { held, rows, now }: { held: WaitingRow[]; rows: WaitingRow[]; now: number },
): Record<string, Outcome> {
  const live = new Set<string>(rows.map((row) => row._id));
  const gone = held.filter((row) => !live.has(row._id) && !outcomes[row._id] && row.expiresAt > now);
  if (gone.length === 0) return outcomes;
  return { ...outcomes, ...Object.fromEntries(gone.map((row) => [row._id, "elsewhere" as const])) };
}

/** Sends one answer from the list. Rejects when it was not recorded and can be tried again. */
export async function answerFromList(
  id: WaitingApproval["_id"],
  decision: ApprovalDecision,
  resolve: (args: { id: WaitingApproval["_id"]; decision: ApprovalDecision }) => Promise<"expired" | null>,
): Promise<Outcome> {
  try {
    return (await resolve({ id, decision })) === "expired" ? "expired" : decision;
  } catch (error) {
    const failure = getAppError(error);
    // The agent or the cron can mark it expired before this clock gets there.
    if (failure?.code === "CONFLICT") return failure.status === "expired" ? "expired" : "elsewhere";
    throw error;
  }
}

/** The same for a question of the agent's own. */
export async function answerQuestionFromList(
  id: WaitingQuestion["_id"],
  given: { optionId: string } | { text: string },
  answer: (args: { id: WaitingQuestion["_id"]; optionId?: string; text?: string }) => Promise<"recorded" | "answered" | "expired">,
): Promise<Outcome> {
  const result = await answer({ id, ...given });
  // "answered" is an earlier answer, which stands.
  return result === "recorded" ? "answered" : result === "answered" ? "elsewhere" : "expired";
}

/**
 * One notification per new question, to a hidden tab whose owner turned them
 * on. Returns the ids to remember. The text never carries the tool's arguments.
 */
export function notifyNewApprovals(
  rows: WaitingRow[],
  {
    seen,
    now,
    hidden,
    enabled,
    show,
  }: {
    seen: string[];
    now: number;
    hidden: boolean;
    enabled: boolean;
    show: (options: { tag: string; body: string }, projectId: WaitingRow["projectId"]) => void;
  },
): string[] {
  const fresh = rows.filter((row) => row.expiresAt > now && !seen.includes(row._id));
  if (fresh.length === 0) return seen;
  if (hidden && enabled) {
    for (const row of fresh) {
      show(
        {
          // Shared by every tab, so the browser keeps one.
          tag: `codenaya-approval-${row._id}`,
          body: isQuestion(row)
            ? `${row.projectName}: the agent has a question for you.`
            : `${row.projectName}: ${providerName(row)} is waiting for your approval.`,
        },
        row.projectId,
      );
    }
  }
  return [...seen, ...fresh.map((row) => row._id)].slice(-MAX_SEEN);
}

/**
 * What a screen reader should hear now, or null. Adds what it covers to `heard`.
 * The `id` keys the message, so the same words twice are read twice.
 */
export function questionsToAnnounce(
  rows: WaitingRow[],
  { heard, inChat, now }: { heard: Set<string>; inChat: ReadonlySet<string>; now: number },
): { id: string; text: string } | null {
  const fresh = rows.filter((row) => row.expiresAt > now && !heard.has(row._id));
  for (const row of fresh) heard.add(row._id);
  // The chat prompt announces its own.
  const unannounced = fresh.filter((row) => !inChat.has(row._id));
  if (unannounced.length === 0) return null;
  const [row] = unannounced;
  const { _id: id, projectName } = row;
  if (unannounced.length > 1) return { id, text: `Needs you: ${unannounced.length} new questions are waiting.` };
  if (isQuestion(row)) return { id, text: `Needs you: ${projectName} asks: ${row.question}` };
  return { id, text: `Needs you: ${projectName} is waiting for your approval to run ${row.toolName}.` };
}
