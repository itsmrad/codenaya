"use client";

import { useState, type CSSProperties } from "react";

import { cn } from "@/lib/utils";
import { streak } from "./streak";

/** Nine days up to yesterday, oldest first: 1 is a day kept. */
const HABITS = [
  { name: "Read ten pages", days: "111101111", ink: "var(--violet)" },
  { name: "Stretch", days: "100111110", ink: "var(--poppy)" },
  { name: "Water the plants", days: "000000111", ink: "var(--leaf)" },
].map((habit) => ({ ...habit, days: Array.from(habit.days, (day) => day === "1") }));

/** The app the example run builds, really running: its streaks come from the streak.ts beside it. */
export const HabitApp = () => {
  const [done, setDone] = useState(() => HABITS.map(() => false));

  return (
    <div className="habit">
      <p className="habit-title">Today</p>
      <p className="habit-note">Miss a day and the thread holds.</p>
      <ul>
        {HABITS.map(({ name, days, ink }, i) => {
          const all = done[i] ? [...days, true] : days;
          const count = streak(all);
          return (
            <li key={name} className="at" style={{ "--at": 5.9 + i * 0.16, "--c": ink } as CSSProperties}>
              <span className="habit-name">{name}</span>
              <span className="habit-count" aria-live="polite">
                <b>{count}</b> {count === 1 ? "day" : "days"}
              </span>
              <div className="habit-days">
                {days.map((kept, day) => (
                  <i
                    key={day}
                    aria-hidden
                    className={cn(
                      kept ? "kept" : (all[day - 1] ?? false) && (all[day + 1] ?? true) && "rest",
                      kept && !all[day - 1] && "first",
                      kept && !all[day + 1] && "last",
                    )}
                  />
                ))}
                <button
                  type="button"
                  aria-pressed={done[i]}
                  aria-label={`${name}, done today`}
                  onClick={() => setDone(done.map((value, j) => (i === j ? !value : value)))}
                  className={cn(done[i] && "kept last", done[i] && !days.at(-1) && "first")}
                >
                  <svg viewBox="0 0 16 16" aria-hidden>
                    <path d="M3.5 8.5l3 3 6-7" fill="none" stroke="currentColor" strokeWidth="2.4" />
                  </svg>
                </button>
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
};
