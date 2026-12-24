import type { ReactNode } from "react";
import { JetBrains_Mono } from "next/font/google";

import { Glyph } from "@/components/glyph/glyph";
import { cn } from "@/lib/utils";
import { RUN_STEPS, STREAK_SOURCE } from "./example-run";
import { HabitApp } from "./habit-app";

import "./sections.css";

const mono = JetBrains_Mono({
  variable: "--font-run",
  preload: false,
  subsets: ["latin"],
  weight: ["400", "500"],
});

const FILES = ["streak.ts", "HabitRow.tsx", "App.tsx", "App.css", "main.tsx"];

/** Keywords, the two function names and comments: enough to read the one short file. */
const highlight = (line: string): ReactNode =>
  line.startsWith("/**") ? (
    <i>{line}</i>
  ) : (
    line
      .split(/\b(export|const|let|for|of|if|break|return|streak|reverse)\b/)
      .map((part, i) =>
        i % 2 === 0 ? part : part === "streak" || part === "reverse" ? <u key={i}>{part}</u> : <b key={i}>{part}</b>,
      )
  );

/** One example run, from the sentence to the running app, in one product window. */
export const WatchItWork = () => (
  <section className={cn("watch", mono.variable)} aria-labelledby="watch-title">
    <div className="w-wrap">
      <div className="w-head">
        <div>
          <h2 id="watch-title" className="w-title">
            Watch it work
          </h2>
          <p className="w-lead">
            One sentence in, a habit tracker out. This is an example run, and the app in it is real: tick a habit.
          </p>
        </div>
        <Glyph name="done" size={250} className="w-mark" />
      </div>
      <div className="w-box" role="group" aria-label="Example run">
        <p className="w-bar">
          <b>habit-tracker</b>
          <span>Example</span>
          <span className="w-live">
            <i />
            Running
          </span>
        </p>
        <div className="w-grid">
          <div className="w-run">
            <p className="w-ask">A habit tracker that forgives a missed day</p>
            <ol>
              {RUN_STEPS.map(({ glyph, rows }) => (
                <li key={glyph} className="w-step">
                  {glyph === "writing" ? (
                    // The approved drawing's own pen, plainer than the shared glyph.
                    <svg viewBox="0 0 40 40" fill="currentColor" aria-hidden>
                      <path d="M16 24V12A12 12 0 0 1 28 0h12v12a12 12 0 0 1-12 12zM0 31h33v9H0z" />
                    </svg>
                  ) : (
                    <Glyph name={glyph} size={20} />
                  )}
                  <div>
                    {rows.map(({ label, files }) => (
                      <p key={label}>
                        {label}{" "}
                        {files.map((file) => (
                          <code key={file}>{file.replace("src/", "")}</code>
                        ))}
                      </p>
                    ))}
                  </div>
                </li>
              ))}
              <li className="w-step">
                <Glyph name="done" size={20} />
                <p>Your habit tracker is running. One missed day pauses a streak, and two in a row end it.</p>
              </li>
            </ol>
          </div>
          <div className="w-code">
            <p className="w-tabs">
              {FILES.map((file) => (
                <span key={file} className={cn(file === "streak.ts" && "on")}>
                  {file}
                </span>
              ))}
            </p>
            <pre>
              <code>
                {STREAK_SOURCE.trimEnd()
                  .split("\n")
                  .map((line, i) => (
                    <span key={i} className={cn(line.includes("break") && "hot")}>
                      {highlight(line)}
                    </span>
                  ))}
              </code>
            </pre>
          </div>
          <HabitApp />
        </div>
      </div>
    </div>
  </section>
);
