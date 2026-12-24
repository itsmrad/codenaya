"use client";

import { useSyncExternalStore } from "react";
import { usePathname } from "next/navigation";

import { SIGN_IN_URL } from "@/features/auth/constants";
import { PENDING_PROMPT_KEY, peekPendingPrompt } from "@/features/projects/utils/pending-prompt";
import { PENDING_TEMPLATE_KEY, peekPendingTemplate } from "@/features/templates/utils/pending-template";

/** Longest prompt shown in full; the rest is in the tooltip. */
export const PROMPT_PREVIEW_LENGTH = 140;

/** Cuts by code points, not UTF-16 units, so an emoji is never split in half. */
export const previewPrompt = (prompt: string) => {
  const chars = Array.from(prompt);
  return chars.length > PROMPT_PREVIEW_LENGTH
    ? `${chars.slice(0, PROMPT_PREVIEW_LENGTH).join("").trimEnd()}…`
    : prompt;
};

// Nothing on the auth pages changes the pending prompt, so there is nothing to subscribe to.
const subscribe = () => () => {};

/** Marks its parent before the first paint when something is saved, so our own line never flashes first. */
const MARK_PENDING = `try{if(localStorage.getItem("${PENDING_PROMPT_KEY}")||localStorage.getItem("${PENDING_TEMPLATE_KEY}"))document.currentScript.parentElement.dataset.pending=""}catch{}`;

/** Longer words are set smaller (auth-scene.css). */
const lengthStep = (words: string) => (words.length > 90 ? 2 : words.length > 48 ? 1 : 0);

/**
 * The headline of the auth pages: what starts once the visitor is signed in (#252),
 * in their own words, or a line of ours when nothing is saved. Storage is only
 * readable in the browser, so the server renders our line. React renders the
 * prompt as text, never HTML.
 */
export const PendingStartNote = () => {
  const prompt = useSyncExternalStore(subscribe, peekPendingPrompt, () => null);
  const template = useSyncExternalStore(subscribe, peekPendingTemplate, () => null);
  const hydrated = useSyncExternalStore(subscribe, () => true, () => false);
  const signIn = usePathname().startsWith(SIGN_IN_URL);
  const after = signIn ? "right after you log in" : "right after you sign up";

  if (prompt || template) {
    const words = prompt ? previewPrompt(prompt) : template!.title;
    return (
      <div role="status">
        <h1 data-long={lengthStep(words)} title={prompt ?? undefined}>
          {words}
        </h1>
        <p>{prompt ? `It starts building ${after}.` : `This template opens ${after}.`}</p>
      </div>
    );
  }

  return (
    <div data-server={hydrated ? undefined : ""} suppressHydrationWarning>
      <script
        type={typeof window === "undefined" ? undefined : "text/plain"}
        suppressHydrationWarning
        dangerouslySetInnerHTML={{ __html: MARK_PENDING }}
      />
      <h1>{signIn ? "Your apps are where you left them" : "One sentence is enough to start"}</h1>
      {!signIn && (
        <p>
          Describe an app and watch an agent write it. <span>The code is yours to export or download.</span>
        </p>
      )}
    </div>
  );
};
