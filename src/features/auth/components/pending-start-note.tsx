"use client";

import { useSyncExternalStore } from "react";
import { usePathname } from "next/navigation";

import { SIGN_IN_URL } from "@/features/auth/constants";
import { PENDING_START_MAX_AGE } from "@/lib/pending-intent";
import { PENDING_PROMPT_KEY, peekPendingPrompt } from "@/features/projects/utils/pending-prompt";
import { PENDING_TEMPLATE_KEY, peekPendingTemplate } from "@/features/templates/utils/pending-template";

/** Longest prompt shown in full; the rest is in the tooltip. */
export const PROMPT_PREVIEW_LENGTH = 140;

/**
 * Cuts between words, or inside one that alone fills half the preview (a link, a script without
 * spaces). Counts code points, not UTF-16 units, so an emoji is never split in half.
 */
export const previewPrompt = (prompt: string, max = PROMPT_PREVIEW_LENGTH) => {
  const chars = Array.from(prompt);
  if (chars.length <= max) return prompt;
  const cut = chars.slice(0, max).join("");
  const words = /\s/.test(chars[max]) ? cut : cut.replace(/\s+\S*$/, "");
  return `${(words.length > max / 2 ? words : cut).trimEnd()}…`;
};

// Nothing on the auth pages changes the pending prompt, so there is nothing to subscribe to.
const subscribe = () => () => {};

/** Longer words are set smaller (auth-scene.css). */
const lengthStep = (words: string) => (words.length > 90 ? 2 : words.length > 48 ? 1 : 0);

/**
 * Runs in the HTML, before the first paint: writes a saved prompt where our own line would
 * stand, so its owner never waits for the app's code to see it. Its source is copied into the
 * page, as are the two functions it is given, so none of them may use anything from outside.
 */
const showSavedPrompt = (
  preview: typeof previewPrompt, step: typeof lengthStep,
  promptKey: string, templateKey: string, maxLength: number, maxAge: number, line: string,
) => {
  try {
    const box = document.currentScript!.parentElement!;
    const raw = localStorage.getItem(promptKey);
    if (raw || localStorage.getItem(templateKey)) box.dataset.pending = "";
    const saved = JSON.parse(raw!);
    const age = Date.now() - saved.savedAt;
    const prompt = saved.value.trim();
    if (!prompt || !(age >= 0 && age <= maxAge)) return;
    const h1 = document.createElement("h1");
    h1.textContent = preview(prompt, maxLength);
    h1.dataset.long = String(step(h1.textContent!));
    const p = document.createElement("p");
    p.textContent = line;
    box.querySelector("[data-early]")!.append(h1, p);
  } catch {
    // Nothing saved, or nothing readable: React decides once it runs.
  }
};

/**
 * The headline of the auth pages: what starts once the visitor is signed in (#252),
 * in their own words, or a line of ours when nothing is saved. Storage is only
 * readable in the browser, so the server renders our line and the script that
 * replaces it. The prompt is always set as text, never HTML.
 */
export const PendingStartNote = () => {
  const prompt = useSyncExternalStore(subscribe, peekPendingPrompt, () => null);
  const template = useSyncExternalStore(subscribe, peekPendingTemplate, () => null);
  const hydrated = useSyncExternalStore(subscribe, () => true, () => false);
  const signIn = usePathname().startsWith(SIGN_IN_URL);
  const after = signIn ? "right after you sign in" : "right after you sign up";

  const promptLine = `It starts building ${after}.`;

  if (prompt || template) {
    const words = prompt ? previewPrompt(prompt) : template!.title;
    return (
      <div role="status">
        <h1 data-long={lengthStep(words)} title={prompt ?? undefined}>
          {words}
        </h1>
        <p>{prompt ? promptLine : `This template opens ${after}.`}</p>
      </div>
    );
  }

  const own = (
    <div data-own>
      <h1>{signIn ? "Your apps are where you left them" : "One sentence is enough to start"}</h1>
      {!signIn && (
        <p>
          Describe an app, and an agent writes it. <span>The code is yours to export or download.</span>
        </p>
      )}
    </div>
  );
  if (hydrated) return own;

  const args = [PENDING_PROMPT_KEY, PENDING_TEMPLATE_KEY, PROMPT_PREVIEW_LENGTH, PENDING_START_MAX_AGE, promptLine];
  return (
    <div suppressHydrationWarning>
      {own}
      <div data-early suppressHydrationWarning dangerouslySetInnerHTML={{ __html: "" }} />
      <script
        type={typeof window === "undefined" ? undefined : "text/plain"}
        suppressHydrationWarning
        dangerouslySetInnerHTML={{
          __html: `(${showSavedPrompt})(${previewPrompt},${lengthStep},${args.map((arg) => JSON.stringify(arg)).join()})`,
        }}
      />
    </div>
  );
};
