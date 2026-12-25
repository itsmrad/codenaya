"use client";

import { useEffect, useRef, useState, type CSSProperties } from "react";

import { streak } from "./streak";

/** Nine days up to yesterday, oldest first: 1 kept, 0 missed, null before the habit began. */
const HABITS: { name: string; days: (0 | 1 | null)[]; ink: string }[] = [
  { name: "Read ten pages", days: [1, 1, 1, 1, 0, 1, 1, 1, 1], ink: "var(--read)" },
  { name: "Stretch", days: [1, 0, 0, 1, 1, 1, 1, 1, 0], ink: "var(--stretch)" },
  { name: "Water the plants", days: [null, null, null, null, null, null, 1, 1, 1], ink: "var(--plants)" },
];
const TODAY = 9;
const NONE = HABITS.map(() => false);
const WEEKDAYS = "SMTWTFS";
/** The middle of a thread, in its 62px high drawing. */
const Y = 31;

/** A habit's thread: a bar between kept days, a thin line over one missed day, nothing over two. */
const Thread = ({ days, width, x }: { days: (0 | 1 | null)[]; width: number; x: (day: number) => number }) => {
  // Today ends the thread, kept or not.
  const knots = days.flatMap((day, i) => (day || i === TODAY ? [i] : []));
  const joined = knots.slice(1).map((to, i) => [knots[i], to]).filter(([from, to]) => to - from <= 2);
  const isBar = ([from, to]: number[]) => to - from === 1 && !!days[to];
  const bars = joined.filter(isBar).map(([from, to]) => `M${x(from)} ${Y}L${x(to)} ${Y}`).join("");
  const thin = joined
    .filter((pair) => !isBar(pair))
    .map(([from, to]) => `M${x(from)} ${Y}Q${(x(from) + x(to)) / 2} ${Y + (to - from - 1) * 20} ${x(to)} ${Y}`)
    .join("");
  /** Where the running streak starts: the last kept day with two missed ones, or nothing, before it. */
  const start = knots.findLast((day, i) => days[day] && !(day - knots[i - 1] <= 2)) ?? 0;

  return (
    <svg aria-hidden viewBox={`0 0 ${width} 62`} preserveAspectRatio="none" fill="none" stroke="var(--c)" strokeLinecap="round">
      <path d={thin} strokeWidth="3" />
      <path d={bars} strokeWidth="21" opacity=".18" style={{ filter: "blur(9px)" }} />
      <path d={bars} strokeWidth="21" />
      <path d={bars} className="w-flow" stroke="#fff" strokeWidth="3" strokeDasharray="26 78" opacity=".55" />
      <g stroke="none">
        {days.slice(0, TODAY).map((day, i) => {
          if (day === null) return <circle key={i} cx={x(i)} cy={Y} r="2.5" fill="#fff" opacity=".2" />;
          if (day) {
            const old = i < start;
            return (
              <g key={i}>
                <circle cx={x(i)} cy={Y} r={old ? 9 : 10.5} fill="var(--c)" opacity={old ? 0.4 : 1} />
                <circle cx={x(i)} cy={Y} r="3.5" fill="#0a1735" opacity={old ? 0.5 : 0.75} />
              </g>
            );
          }
          const held = days[i - 1] && (days[i + 1] || i === TODAY - 1);
          return (
            <circle
              key={i}
              cx={x(i)}
              cy={held ? Y + 10 : Y}
              r={held ? 5 : 4}
              fill="var(--app)"
              stroke={held ? "var(--c)" : "#ffffff55"}
              strokeWidth="2.5"
            />
          );
        })}
      </g>
    </svg>
  );
};

/**
 * The app the example run builds, really running: its streaks come from the
 * streak.ts beside it. It ticks its own habits until the visitor takes over.
 */
export const HabitApp = () => {
  const app = useRef<HTMLDivElement>(null);
  const [done, setDone] = useState(NONE);
  const [taken, setTaken] = useState(false);
  // Known only in the browser; the server draws at the laptop width, and the drawing stretches to fit.
  const [here, setHere] = useState<{ width: number; weekday: number }>();
  const width = here?.width ?? 540;
  const x = (day: number) => 13 + ((width - 38) * day) / TODAY;
  const left = (day: number) => `${(x(day) / width) * 100}%`;
  const kept = done.filter(Boolean).length;

  useEffect(() => {
    const row = app.current?.querySelector(".w-days");
    if (!row) return;
    const size = new ResizeObserver(([{ contentRect }]) =>
      setHere({ width: contentRect.width, weekday: new Date().getDay() }),
    );
    size.observe(row);
    return () => size.disconnect();
  }, []);

  useEffect(() => {
    const node = app.current;
    if (!node || taken || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let timer: ReturnType<typeof setInterval> | undefined;
    let step = 0;
    const seen = new IntersectionObserver(
      (entries) => {
        clearInterval(timer);
        if (!entries.at(-1)?.isIntersecting) return;
        timer = setInterval(() => {
          if (node.contains(document.activeElement)) return;
          // One habit a beat, a rest with all three done, then a new day.
          step = (step + 1) % 7;
          const next = step - 1;
          if (next >= 0 && next < 3) setDone((all) => all.map((value, i) => value || i === next));
          else if (step === 6) setDone(NONE);
        }, 1300);
      },
      { threshold: 0.35 },
    );
    seen.observe(node);
    return () => {
      clearInterval(timer);
      seen.disconnect();
    };
  }, [taken]);

  return (
    <div className="w-app" ref={app}>
      <div className="w-top">
        <div>
          <p className="w-today">Today</p>
          <p className="w-sub">Miss a day and the thread holds.</p>
        </div>
        <div className="w-ring">
          <svg viewBox="0 0 66 66" aria-hidden>
            <circle cx="33" cy="33" r="29" />
            <circle
              cx="33"
              cy="33"
              r="29"
              pathLength="1"
              // Not a style: the page's noscript rule shows whatever an inline style hides.
              opacity={kept ? 1 : 0}
              style={{ strokeDasharray: `${kept / HABITS.length} 1` }}
            />
          </svg>
          <span aria-live={taken ? "polite" : "off"}>
            {kept}/{HABITS.length}
          </span>
        </div>
      </div>
      <div className="w-days" aria-hidden>
        {HABITS[0].days.map((_, i) => (
          <span key={i} className="old" style={{ left: left(i) }}>
            {here && WEEKDAYS[(here.weekday - TODAY + i + 14) % 7]}
          </span>
        ))}
        <span className="now" style={{ left: left(TODAY) }}>
          Today
        </span>
      </div>
      <ul>
        {HABITS.map(({ name, days, ink }, i) => {
          // Today still open is not a miss.
          const count = streak([...days, ...(done[i] ? [1] : [])].map(Boolean));
          return (
            <li key={name} className="w-habit" style={{ "--c": ink } as CSSProperties}>
              <div className="w-row">
                <span className="w-name">{name}</span>
                <span className="w-num">
                  {/* Keyed so a new number drops in. */}
                  <b key={count}>{count}</b> days
                </span>
              </div>
              <div className="w-thread">
                <Thread days={[...days, done[i] ? 1 : 0]} width={width} x={x} />
                <button
                  type="button"
                  aria-pressed={done[i]}
                  aria-label={`${name}, done today`}
                  style={{ left: left(TODAY) }}
                  onClick={() => {
                    setTaken(true);
                    setDone(done.map((value, j) => (i === j ? !value : value)));
                  }}
                >
                  <svg viewBox="0 0 24 24" aria-hidden>
                    <path d="M5 12.5l4.6 4.6L19 7.5" />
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
