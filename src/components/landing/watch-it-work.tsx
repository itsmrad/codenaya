import type { CSSProperties, ReactNode } from "react";
import { Brain, CheckCircle2, FilePen, FilePlus2, FolderPlus, Hammer, type LucideIcon } from "lucide-react";

import { Glyph } from "@/components/glyph/glyph";
import type { GlyphName } from "@/components/glyph/glyphs";
import { RUN_STEPS, STREAK_SOURCE } from "./example-run";
import { HabitApp } from "./habit-app";
import { RunPlayer } from "./run-player";

import "./sections.css";

/** When something arrives in the run, in seconds; `until` is when it leaves. */
const at = (seconds: number, until?: number) => ({ "--at": seconds, "--until": until }) as CSSProperties;

const ICONS: Record<string, LucideIcon> = {
  scaffoldViteApp: FolderPlus,
  createFiles: FilePlus2,
  updateFile: FilePen,
  checkBuild: Hammer,
};

/** The run's state, standing on the window: each shape for as long as its steps take. */
const STAGES: { glyph: GlyphName; from: number; until?: number }[] = [
  { glyph: "thinking", from: 0.5, until: 2.2 },
  { glyph: "writing", from: 2.2, until: 4.7 },
  { glyph: "running", from: 4.7, until: 5.9 },
  { glyph: "done", from: 5.9 },
];

const FILES = [
  { name: "App.css", at: 1.6 },
  { name: "App.tsx", at: 1.6 },
  { name: "HabitRow.tsx", at: 2.5 },
  { name: "main.tsx", at: 1.6 },
  { name: "streak.ts", at: 2.5 },
];

/** Keywords and comments only: enough to read the one short file. */
const highlight = (line: string): ReactNode =>
  line.startsWith("/**") ? (
    <span className="run-comment">{line}</span>
  ) : (
    line
      .split(/\b(export|const|let|for|of|if|break|return)\b/)
      .map((part, i) => (i % 2 ? <b key={i}>{part}</b> : part))
  );

/** One example run, from the sentence to the running app, in one product window. */
export const WatchItWork = () => (
  <section className="watch" aria-labelledby="watch-title">
    <h2 id="watch-title" className="section-title">
      Watch it work
    </h2>
    <p className="watch-say">
      One sentence in, a habit tracker out. This is an example run, and the app in it is real: tick a habit.
    </p>
    <RunPlayer>
      <div className="run-stage" aria-hidden>
        {STAGES.map(({ glyph, from, until }) => (
          <span key={glyph} className={until ? "at until" : "at"} style={at(from, until)}>
            <Glyph name={glyph} size={250} animate />
          </span>
        ))}
      </div>
      <div className="run-window" role="group" aria-label="Example run">
        <p className="run-bar">
          habit-tracker <span>Example</span>
        </p>

        <div className="run-chat">
          <p className="run-prompt at" style={at(0.1)}>
            A habit tracker that forgives a missed day
          </p>
          <ol>
            {RUN_STEPS.map(({ glyph, rows }) => (
              <li key={glyph}>
                <span className="at" style={at(rows[0].at - 0.2)}>
                  <Glyph name={glyph} size={40} animate />
                </span>
                <div>
                  {rows.map(({ at: seconds, tool, label, files }) => {
                    const Icon = (tool && ICONS[tool]) || Brain;
                    return (
                      <p key={label} className="run-step at" style={at(seconds)}>
                        <Icon aria-hidden />
                        <span>{label}</span>
                        {files.length > 0 && (
                          <span className="run-files">
                            {files.map((file) => (
                              <code key={file}>{file.replace("src/", "")}</code>
                            ))}
                          </span>
                        )}
                        {tool === "checkBuild" && <CheckCircle2 aria-hidden />}
                      </p>
                    );
                  })}
                </div>
              </li>
            ))}
            <li>
              <span className="at" style={at(6.6)}>
                <Glyph name="done" size={40} animate />
              </span>
              <p className="run-reply" style={at(6.8)}>
                Your habit tracker is running. One missed day pauses a streak, and two in a row end it.
              </p>
            </li>
          </ol>
        </div>

        <div className="run-code">
          <ul>
            {FILES.map((file) => (
              <li key={file.name} className="at" style={at(file.at)} data-open={file.name === "streak.ts" || undefined}>
                {file.name}
              </li>
            ))}
          </ul>
          <pre>
            <code>
              {STREAK_SOURCE.trimEnd()
                .split("\n")
                .map((line, i) => (
                  <span key={i} className="at" style={at(2.7 + i * 0.13)}>
                    {highlight(line)}
                    {"\n"}
                  </span>
                ))}
            </code>
          </pre>
        </div>

        <div className="run-preview">
          <p className="run-wait until" style={at(0, 5.6)} aria-hidden>
            <Glyph name="preview" size={40} />
            Preview opens when the app runs
          </p>
          <div className="run-app at" style={at(5.6)}>
            <HabitApp />
          </div>
        </div>
      </div>
    </RunPlayer>
  </section>
);
