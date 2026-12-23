import { vi } from "vitest";

/** Test helpers for routes that bound a model call with `AbortSignal.timeout`. */

/** Fake timers, with `AbortSignal.timeout` on them: Node's own timer ignores fake ones. */
export function fakeTimeoutSignal() {
  vi.useFakeTimers();
  vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) => {
    const controller = new AbortController();
    setTimeout(() => controller.abort(new DOMException("Timed out", "TimeoutError")), ms);
    return controller.signal;
  });
}

/** A `generateObject` that only ever ends when its signal aborts. */
export const neverAnswers = ({ abortSignal }: { abortSignal?: AbortSignal }) =>
  new Promise<never>((_, reject) => {
    abortSignal?.addEventListener("abort", () => reject(abortSignal.reason));
  });
