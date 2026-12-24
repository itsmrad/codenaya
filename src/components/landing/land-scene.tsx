"use client";

import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { Pause, Play } from "lucide-react";

import { useHydratedReducedMotion } from "@/hooks/use-hydrated-reduced-motion";

import { useLandingTheme } from "./landing-theme";

import "./land-scene.css";

const HOURS = ["dawn", "day", "dusk", "night"] as const;

/** The visitor's own hour in the light theme; the dark theme is always night (land-scene.css). The script below repeats these hours. */
export const lightHour = (hour = new Date().getHours()) => (hour >= 5 && hour < 10 ? "dawn" : hour >= 10 && hour < 17 ? "day" : "dusk");

const never = () => () => {};
const savesData = () => (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData === true;

/**
 * The drawn land behind the hero and the sign-in pages: a still picture, which after
 * idle becomes an eight-second loop of the same land, except under reduced motion or Save-Data.
 * The loop is always the file beside the still that is showing, so hour, theme and screen
 * shape are decided once, in CSS and <picture>. Without JavaScript the day still stays.
 * `children` places the pause button where it covers nothing.
 */
export const LandScene = ({ name, className, children }: { name: "hero" | "auth"; className: string; children: (pause: ReactNode) => ReactNode }) => {
  const { theme } = useLandingTheme();
  const reduceMotion = useHydratedReducedMotion();
  const hour = useSyncExternalStore(never, () => lightHour(), () => "day");
  const art = useRef<HTMLDivElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const [loop, setLoop] = useState<string>();
  const [paused, setPaused] = useState(false);

  useEffect(() => {
    const stills = art.current;
    if (!stills || reduceMotion || savesData()) return;
    let current = true;
    const find = () => {
      if (!current) return;
      const still = Array.from(stills.querySelectorAll("img")).find((img) => img.complete && img.currentSrc && img.getClientRects().length);
      if (still) setLoop(still.currentSrc.replace(/\.webp$/, ""));
    };
    // Safari has no requestIdleCallback.
    const idle = window.requestIdleCallback ?? ((run: () => void) => window.setTimeout(run, 200));
    const wait = () => void idle(find);
    if (document.readyState === "complete") wait();
    else window.addEventListener("load", wait);
    // A still also loads when the theme or the screen's shape brings up another one.
    stills.addEventListener("load", wait, true);
    return () => {
      current = false;
      window.removeEventListener("load", wait);
      stills.removeEventListener("load", wait, true);
      setLoop(undefined);
    };
  }, [theme, reduceMotion]);

  useEffect(() => {
    const player = video.current;
    if (!player) return;
    // A refused play() leaves the still picture.
    const seen = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting && !paused) player.play().catch(() => {});
      else player.pause();
    });
    seen.observe(player);
    return () => seen.disconnect();
  }, [loop, paused]);

  return (
    <div data-hour={hour} suppressHydrationWarning className={`scene ${className}`}>
      {/* The hour before the first paint. React never runs a script it renders in the browser, and warns about one unless it is a data block. */}
      <script
        type={typeof window === "undefined" ? undefined : "text/plain"}
        suppressHydrationWarning
        dangerouslySetInnerHTML={{
          __html: `{let h=new Date().getHours();document.currentScript.parentElement.dataset.hour=h>=5&&h<10?"dawn":h>=10&&h<17?"day":"dusk"}`,
        }}
      />
      <div ref={art} className="scene-art" aria-hidden>
        {HOURS.map((time) => (
          <picture key={time} data-hour={time}>
            <source media={name === "hero" ? "(max-width: 700px)" : "(max-width: 555px)"} srcSet={`/landing/v2/${name}-phone-${time}.webp`} />
            {/* A plain img: next/image cannot swap drawings. Lazy, so a hidden one is never fetched. */}
            <img src={`/landing/v2/${name}-${time}.webp`} alt="" loading="lazy" fetchPriority="high" />
          </picture>
        ))}
        {loop && (
          <video
            key={loop}
            ref={video}
            muted
            loop
            playsInline
            disablePictureInPicture
            tabIndex={-1}
            onPlaying={(event) => (event.currentTarget.dataset.live = "")}
          >
            <source src={`${loop}.webm`} type='video/webm; codecs="av01.0.12M.08"' />
            <source src={`${loop}.mp4`} type="video/mp4" />
          </video>
        )}
      </div>
      {children(
        loop && (
          <button type="button" className="scene-pause" onClick={() => setPaused(!paused)}>
            {paused ? <Play aria-hidden /> : <Pause aria-hidden />}
            <span className="sr-only">{paused ? "Play the moving picture" : "Pause the moving picture"}</span>
          </button>
        ),
      )}
    </div>
  );
};
