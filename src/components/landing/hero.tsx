"use client";

import { useEffect, useRef, useState, type MouseEvent } from "react";

import type { ComposerMode } from "@/features/conversations/components/plan-mode-toggle";
import { LandingPromptComposer } from "./landing-prompt-composer";
import { useLandingTheme } from "./landing-theme";
import { useHydratedReducedMotion } from "./reveal";

import "./hero.css";

const EXAMPLES = [
  "A habit tracker that forgives a missed day",
  "A booking page for my pottery class",
  "A reading log for nine-year-olds",
  "Split a dinner bill from a photo",
];

/** The next example every few seconds, while someone can see it change. */
const useExample = (running: boolean) => {
  const [index, setIndex] = useState(0);
  useEffect(() => {
    if (!running) return;
    const id = setInterval(() => document.hidden || setIndex((i) => (i + 1) % EXAMPLES.length), 4200);
    return () => clearInterval(id);
  }, [running]);
  return EXAMPLES[index];
};

/** Each screen shape has its own drawing; the media queries match hero.css. */
const SHAPES = [
  ["(max-width: 700px)", "phone"],
  ["(max-width: 1180px)", "t1024"],
  ["(min-aspect-ratio: 5/3)", "d1920"],
] as const;

/** One layer of the still land: the whole drawing, or only the grass that stands before the text. */
const Still = ({ theme, layer }: { theme: "light" | "dark"; layer: "back" | "front" }) => {
  const hour = theme === "dark" ? "night" : "day";
  const file = (shape: string) => `/landing/${shape}-${hour}${layer === "front" ? "-feet" : ""}.webp`;
  return (
    <picture data-theme={theme}>
      {SHAPES.map(([media, shape]) => (
        <source key={shape} media={media} srcSet={file(shape)} />
      ))}
      {/* A plain img: next/image cannot swap drawings, and re-encoding would change the inks land.js reads back.
          Lazy, so the hidden theme's drawing is never fetched. */}
      <img
        data-land={layer}
        data-hour={hour}
        src={file("d1440")}
        alt=""
        aria-hidden
        loading="lazy"
        fetchPriority={layer === "back" ? "high" : "auto"}
      />
    </picture>
  );
};

type Land = ReturnType<typeof import("./land").mountLand>;

/** The visitor's own hour by day; the dark theme is always night. */
const hourNow = (theme: "light" | "dark") => {
  if (theme === "dark") return "night";
  const hour = new Date().getHours();
  return hour >= 5 && hour < 10 ? "dawn" : hour >= 10 && hour < 17 ? "day" : "dusk";
};

const savesData = () => (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData === true;

const LAND_MODES = { build: "Build", plan: "Plan", swarm: "Swarm" } as const;

/** Clicking the empty part of the box, or Build with nothing written yet, puts the cursor in it. */
const focusPrompt = (event: MouseEvent<HTMLDivElement>) => {
  const target = event.target as Element;
  if (target.closest("button")) return;
  target.closest(".composer-window")?.querySelector("textarea")?.focus();
};

/**
 * The hero: a headline standing in a drawn landscape, with the working prompt box
 * in its grass. The drawing is a still picture; after idle it comes alive at the
 * visitor's hour (land.js), except under reduced motion or Save-Data.
 */
export const LandingHero = () => {
  const { theme } = useLandingTheme();
  const reduceMotion = useHydratedReducedMotion();
  const example = useExample(!reduceMotion);
  const scene = useRef<HTMLDivElement>(null);
  const land = useRef<Land>(null);

  useEffect(() => {
    if (reduceMotion || savesData()) return;
    let gone = false;
    const wake = async () => {
      const { mountLand } = await import("./land");
      if (gone || !scene.current) return;
      land.current = mountLand(scene.current, { printed: theme === "dark" ? "night" : "day", hour: hourNow(theme) });
    };
    // Safari has no requestIdleCallback. A failed import leaves the still picture.
    const idle = window.requestIdleCallback ?? ((run: () => void) => window.setTimeout(run, 200));
    idle(() => void (gone || wake().catch(() => {})));
    return () => {
      gone = true;
      land.current?.destroy();
      land.current = null;
    };
  }, [theme, reduceMotion]);

  // The visitor's words grow while sign-in loads. In its own task, so it never holds the redirect.
  const plant = (prompt: string, mode: ComposerMode) => {
    setTimeout(() => land.current?.plant(prompt, LAND_MODES[mode]), 0);
  };

  return (
    <section className="land">
      {/* `/` streams its page into a hidden block that a script reveals; without JavaScript, CSS does.
          In the theme layer, whose !important beats the one Preflight puts on [hidden]. */}
      <noscript>
        <style>
          {'@layer theme{[hidden][id^="S:"]{display:block!important}template[id^="B:"]+*{display:none!important}main [style*="opacity:0"]{opacity:1!important}}'}
        </style>
      </noscript>
      <div ref={scene} className="land-scene">
        <Still theme="light" layer="back" />
        <Still theme="dark" layer="back" />
        <h1 className="land-title">
          <span>Your words, </span>
          <span>
            up and <i className="not-italic">running</i>
          </span>
        </h1>
        <div className="land-composer" onClick={focusPrompt}>
          <p className="land-say">
            Describe an app. An agent writes the code in a cloud sandbox, and you watch it run.
          </p>
          <LandingPromptComposer placeholder={example} onSubmitted={plant} />
        </div>
        <Still theme="light" layer="front" />
        <Still theme="dark" layer="front" />
      </div>
    </section>
  );
};
