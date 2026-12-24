"use client";

/** Back to the hero's prompt box, with the cursor in it. Without a script it is a link to the top. */
export const StartLink = () => (
  <a
    href="#top"
    className="close-start"
    onClick={(event) => {
      const box = document.querySelector<HTMLTextAreaElement>(".land-composer textarea");
      if (!box) return;
      event.preventDefault();
      // Focus first: phones open the keyboard only inside the tap itself.
      box.focus({ preventScroll: true });
      const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
      window.scrollTo({ top: 0, behavior: still ? "instant" : "smooth" });
    }}
  >
    Write your first prompt
  </a>
);
