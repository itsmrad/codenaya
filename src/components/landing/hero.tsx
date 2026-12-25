"use client";

import { useEffect, useState, type MouseEvent } from "react";

import { PROMPT_EXAMPLES } from "@/features/projects/utils/prompt-examples";
import { useHydratedReducedMotion } from "@/hooks/use-hydrated-reduced-motion";

import { BoxGrass } from "./box-grass";
import { LandScene } from "./land-scene";
import { LandingPromptComposer } from "./landing-prompt-composer";

import "./hero.css";

/** The next example every few seconds, while someone can see it change. */
const useExample = (running: boolean) => {
  const [index, setIndex] = useState(0);
  useEffect(() => {
    if (!running) return;
    const id = setInterval(() => document.hidden || setIndex((i) => (i + 1) % PROMPT_EXAMPLES.length), 4200);
    return () => clearInterval(id);
  }, [running]);
  return PROMPT_EXAMPLES[index];
};

/** Clicking the empty part of the box, or Start with nothing written yet, puts the cursor in it. */
const focusPrompt = (event: MouseEvent<HTMLDivElement>) => {
  const target = event.target as Element;
  if (target.closest("button")) return;
  target.closest(".composer-window")?.querySelector("textarea")?.focus();
};

/**
 * The hero: a headline in the sky of a drawn land, with the working prompt box
 * lifted over its meadow. The land moves (land-scene.tsx); the words and the box are HTML.
 */
export const LandingHero = ({ restrictFree }: { restrictFree?: boolean }) => {
  const example = useExample(!useHydratedReducedMotion());

  return (
    <section className="land">
      {/* `/` streams its page into a hidden block that a script reveals; without JavaScript, CSS does.
          In the theme layer, whose !important beats the one Preflight puts on [hidden]. */}
      <noscript>
        <style>
          {'@layer theme{[hidden][id^="S:"]{display:block!important}template[id^="B:"]+*{display:none!important}main [style*="opacity:0"]{opacity:1!important}}'}
        </style>
      </noscript>
      <LandScene name="hero" className="land-scene">
        {(pause) => (
          <>
            <h1 className="land-title">
              <span>Your words, </span>
              <span>
                up and <i className="not-italic">running</i>
              </span>
            </h1>
            <div className="land-composer" onClick={focusPrompt}>
              {pause}
              <p className="land-say">
                Describe an app. An agent writes the code in a cloud sandbox, and you watch it run.
              </p>
              <LandingPromptComposer placeholder={example} restrictFree={restrictFree} />
              <BoxGrass />
            </div>
          </>
        )}
      </LandScene>
    </section>
  );
};
