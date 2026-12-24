import { useEffect, useState } from "react";
import { toast } from "sonner";

import { MAX_LINKED_PROMPT_LENGTH, parseLinkedPrompt, savePendingLinkedPrompt, takePendingLinkedPrompt } from "../utils/linked-prompt";

/**
 * The request of a `/?prompt=` link, for the box to start with, and a way to
 * drop it once it was used. It only fills the box: the visitor presses Start.
 */
export const useLinkedPrompt = (signedIn: boolean) => {
  const [prompt, setPrompt] = useState<string>();

  useEffect(() => {
    const linked = parseLinkedPrompt(window.location.search);
    // Always taken when signed in, so an old one can't come back later.
    const saved = signedIn ? takePendingLinkedPrompt() : null;
    if (linked && signedIn) {
      // Read once: a reload or the way back must not fill it in again.
      const url = new URL(window.location.href);
      url.searchParams.delete("prompt");
      window.history.replaceState(null, "", url);
    }
    if (linked && "tooLong" in linked) {
      toast.error(`The request in this link is too long. A link can carry ${MAX_LINKED_PROMPT_LENGTH.toLocaleString("en-US")} characters.`, { id: "linked-prompt" });
      return;
    }
    const text = linked?.prompt ?? saved;
    if (!text) return;
    if (!signedIn) savePendingLinkedPrompt(text);
    // The address and storage can only be read after mount: the landing page is prerendered.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setPrompt(text);
    toast.info("This request came from a link. Read it before you press Start.", { id: "linked-prompt" });
  }, [signedIn]);

  return [prompt, () => setPrompt(undefined)] as const;
};
