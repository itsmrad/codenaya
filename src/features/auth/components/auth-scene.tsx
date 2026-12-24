import type { ReactNode } from "react";

import "./auth-scene.css";

/** One hour of the landing page's still land, in auth-scene.css's screen shapes; lazy, so the hidden theme's drawing is never fetched. */
const Land = ({ hour }: { hour: "day" | "night" }) => (
  <picture data-hour={hour}>
    <source media="(max-width: 555px)" srcSet={`/landing/phone-${hour}.webp`} />
    <source media="(max-width: 900px)" srcSet={`/landing/t1024-${hour}.webp`} />
    <source media="(max-width: 2000px) and (max-height: 839px)" srcSet={`/landing/auth-t1024-${hour}.webp`} />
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

/** The card before Clerk's form arrives: the same place, width and height. Sign-up asks for a second field. */
export const AuthCardLoading = ({ signUp = false }: { signUp?: boolean }) => (
  <div role="status" aria-label="Loading" className="auth-wait">
    <i className="title" />
    <i className="half" />
    <i className="half" />
    <i className="field" />
    {signUp && <i className="field" />}
    <i className="go" />
  </div>
);
