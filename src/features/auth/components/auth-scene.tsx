"use client";

import type { ReactNode } from "react";

import { LandScene } from "@/components/landing/land-scene";

import "./auth-scene.css";

/**
 * The frame of the auth pages: words in the sky, a card standing in the meadow, the sun
 * behind it. The land hangs on the card's foot, so the two never part at any screen size.
 */
export const AuthScene = ({ words, children }: { words?: ReactNode; children: ReactNode }) => (
  <LandScene name="auth" className="auth">
    {(pause) => (
      <>
        <div className="auth-words">{words}</div>
        <div className="auth-stand">
          <div className="auth-card">{children}</div>
        </div>
        {pause}
      </>
    )}
  </LandScene>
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
