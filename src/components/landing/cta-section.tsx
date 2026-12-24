import { StartLink } from "./start-link";

import "./closing.css";

/**
 * The end of the page answers its start: the hero's land at night, in both
 * themes, and one button back to the prompt box. The footer is set in the ink
 * this drawing ends in.
 */
export const LandingCTA = () => (
  <section className="close" aria-labelledby="close-title">
    <picture>
      <source media="(max-width: 780px)" srcSet="/landing/phone-night.webp" />
      <source media="(max-width: 1300px)" srcSet="/landing/t1024-night.webp" />
      {/* A plain img: re-encoding would blur the drawing's dots. */}
      <img src="/landing/d1440-night.webp" alt="" loading="lazy" decoding="async" />
    </picture>
    <div className="close-words">
      <h2 id="close-title" className="section-title">
        <span>Say </span>
        <span>the word</span>
      </h2>
      <p>One sentence is enough to start.</p>
      <StartLink />
    </div>
  </section>
);
