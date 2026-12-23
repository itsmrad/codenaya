import ky, { HTTPError, TimeoutError } from "ky";

import type { Id } from "../../../convex/_generated/dataModel";

/** What stopped a run, logged by the cancel route (#608). */
export type CancelSource = "esc" | "button";

/**
 * Send turns into Stop in place, so a Stop this soon after the run began may
 * be the second click of a double-click on Send, not a decision (#608).
 */
export const STOP_GRACE_MS = 1500;

/** How long after a first Esc a second one stops the run. */
export const ESC_CONFIRM_MS = 2000;

/**
 * An open dialog, popover, menu or select (Radix marks each with its role and
 * `data-state="open"`). Esc belongs to it, not to the run.
 */
export const OPEN_OVERLAY =
  ":is([role=dialog],[role=alertdialog],[role=menu],[role=listbox])[data-state=open]";

/**
 * Whether this keydown should stop the running agent: a fresh Esc that nothing
 * else handled, with no overlay open to close first (#608). The overlay closes
 * on the same keydown, so it is still in the DOM when this runs.
 */
export const shouldEscapeCancelRun = (
  event: KeyboardEvent,
  root: { querySelector(selectors: string): Element | null } = document,
) =>
  event.key === "Escape" &&
  !event.defaultPrevented &&
  !event.repeat &&
  !root.querySelector(OPEN_OVERLAY);

/**
 * Esc stops a run only when pressed twice within `ESC_CONFIRM_MS`: one stray
 * Esc stopped a first build after 0 steps (#608). Returns "confirm" for a first
 * press (ask for the second), "stop" for the second, null when Esc isn't the
 * run's (see `shouldEscapeCancelRun`). Make one per run.
 */
export const escapeToStop = () => {
  let firstPressAt = -Infinity;
  return (
    event: KeyboardEvent,
    now = Date.now(),
    root?: Parameters<typeof shouldEscapeCancelRun>[1],
  ): "confirm" | "stop" | null => {
    if (!shouldEscapeCancelRun(event, root)) return null;
    if (now - firstPressAt < ESC_CONFIRM_MS) {
      firstPressAt = -Infinity;
      return "stop";
    }
    firstPressAt = now;
    return "confirm";
  };
};

/**
 * The Stop button's presses during a run that began at `startedAt`. One within
 * `STOP_GRACE_MS` returns "confirm" (ask for a second, as Esc does); any other
 * press stops the run. Make one per run.
 */
export const pressToStop = (startedAt: number) => {
  let asked = false;
  return (now = Date.now()): "confirm" | "stop" => {
    if (asked || now - startedAt >= STOP_GRACE_MS) return "stop";
    asked = true;
    return "confirm";
  };
};

/** A little above the cancel route's `maxDuration`, so the server ends first. */
export const CANCEL_TIMEOUT_MS = 65_000;

/**
 * Posts to the cancel route. Null when no answer came in time, from here or
 * from the host (504): the stop may still have worked, so that is no failure
 * to report. The message's status says whether the run stopped.
 */
const postCancel = async <T>(json: object): Promise<T | null> => {
  try {
    return await ky.post("/api/messages/cancel", { json, timeout: CANCEL_TIMEOUT_MS, retry: 0 }).json<T>();
  } catch (error) {
    if (error instanceof TimeoutError || (error instanceof HTTPError && error.response.status === 504)) return null;
    throw error;
  }
};

/** Asks the server to stop the project's run; resolves to whether it answered in time. */
export const cancelRun = async (projectId: string, source: CancelSource) =>
  (await postCancel({ projectId, source })) !== null;

/** Stops the run and restores the files from before it. Null when no answer came in time. */
export const stopAndUndoRun = (projectId: string, messageId: Id<"messages">) =>
  postCancel<{ undoCheckpointId: Id<"checkpoints"> | null }>({ projectId, messageId, source: "button", undo: true });
