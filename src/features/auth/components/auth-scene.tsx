import type { ReactNode } from "react";

import "./auth-scene.css";

/** One hour of the landing page's still land; lazy, so the hidden theme's drawing is never fetched. */
const Land = ({ hour }: { hour: "day" | "night" }) => (
  <picture data-hour={hour}>
    <source media="(max-width: 700px)" srcSet={`/landing/phone-${hour}.webp`} />
    <source media="(max-width: 1180px)" srcSet={`/landing/t1024-${hour}.webp`} />
    {/* A plain img: re-encoding would blur the drawing's dots. */}
    <img src={`/landing/d1440-${hour}.webp`} alt="" aria-hidden loading="lazy" fetchPriority="high" />
  </picture>
);

/**
 * The frame of the auth pages: words in the sky, a card standing on the hill, the sun
 * behind it. The land hangs on the card, so the two never part at any screen size.
 */
export const AuthScene = ({ words, children }: { words?: ReactNode; children: ReactNode }) => (
  <section className="auth">
    <div className="auth-words">{words}</div>
    <div className="auth-stand">
      <Land hour="day" />
      <Land hour="night" />
      <div className="auth-card">{children}</div>
    </div>
  </section>
);

/** The card before Clerk's form arrives: the same place, width and height. */
export const AuthCardLoading = () => (
  <div role="status" className="auth-wait">
    <span className="sr-only">Loading</span>
    <i />
    <i />
    <i />
    <i />
  </div>
);
