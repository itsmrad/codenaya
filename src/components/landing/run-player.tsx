"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { RotateCcw } from "lucide-react";

/**
 * Plays the example run once when it comes into view, and again on Replay. The
 * run itself is server HTML in its finished state; sections.css moves it while
 * `data-run` is "playing", so without JavaScript or motion it is simply done.
 */
export const RunPlayer = ({ children }: { children: ReactNode }) => {
  const run = useRef<HTMLDivElement>(null);

  const play = () => {
    const node = run.current;
    if (!node) return;
    node.dataset.run = "ready";
    void node.offsetWidth; // Restarts the CSS animations.
    node.dataset.run = "playing";
  };

  useEffect(() => {
    const node = run.current;
    if (!node || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    // Cleared just before it scrolls in, so nobody sees the end first.
    const near = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return;
      near.disconnect();
      node.dataset.run ??= "ready";
    }, { rootMargin: "0px 0px 15% 0px" });
    const here = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return;
      here.disconnect();
      play();
    }, { rootMargin: "0px 0px -45% 0px" });
    near.observe(node);
    here.observe(node);
    return () => {
      near.disconnect();
      here.disconnect();
      delete node.dataset.run;
    };
  }, []);

  return (
    <div
      ref={run}
      className="run"
      onAnimationEnd={(event) => {
        // The reply is the last thing to arrive; every loop stops with it.
        if (event.animationName === "run-end") delete event.currentTarget.dataset.run;
      }}
    >
      {children}
      <button type="button" onClick={play} className="run-replay">
        <RotateCcw aria-hidden /> Replay
      </button>
    </div>
  );
};
