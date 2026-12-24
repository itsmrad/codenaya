/**
 * When a scheduled bot is due (ADR 0017). Plain TS with relative imports only,
 * like `limits.ts`: Convex and the UI use the same rules.
 */

export type BotSchedule = {
  every: "hour" | "6hours" | "day" | "weekdays" | "week";
  /** Local "HH:MM". An hourly schedule uses only its minutes; "6hours" is due then and 6, 12 and 18 hours from it. */
  time: string;
  /** 0 is Sunday. Only for "week". */
  weekday?: number;
  /** IANA name, such as "Europe/Berlin". */
  timeZone: string;
  /** Starts only when a project file changed since the last completed run. */
  onlyIfChanged?: boolean;
  /** Its runs only read files and suggest what to do next. */
  suggestOnly?: boolean;
};

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** Returns the first reason the schedule is invalid, or null when it is valid. */
export function validateSchedule({ every, time, weekday, timeZone }: BotSchedule): string | null {
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) return "The time must look like 09:30";
  if (every === "week" ? !Number.isInteger(weekday) || weekday! < 0 || weekday! > 6 : weekday !== undefined) {
    return every === "week" ? "Pick a day of the week" : "Only a weekly schedule has a day of the week";
  }
  try {
    new Intl.DateTimeFormat("en-US", { timeZone });
  } catch {
    return "Unknown time zone";
  }
  return null;
}

/** How far the zone's clocks are ahead of UTC, in ms. */
function offsetsOf(timeZone: string) {
  const format = new Intl.DateTimeFormat("en-US", {
    timeZone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric",
    hour: "numeric", minute: "numeric", second: "numeric",
  });
  return (at: number) => {
    const part = Object.fromEntries(format.formatToParts(at).map(({ type, value }) => [type, Number(value)]));
    const local = Date.UTC(part.year, part.month - 1, part.day, part.hour, part.minute, part.second);
    return local - Math.floor(at / 1000) * 1000;
  };
}

/**
 * The first due time after `after`. Where clocks change, a local time that
 * comes twice is due the first time, and one that is skipped is due as much
 * later as the clocks jumped. An hourly schedule goes on every real hour.
 */
export function nextRunAt({ every, time, weekday, timeZone }: BotSchedule, after: number): number {
  const offsetAt = offsetsOf(timeZone);
  const [hours, minutes] = time.split(":").map(Number);
  const local = after + offsetAt(after);

  if (every === "hour") {
    const due = Math.floor(local / HOUR) * HOUR + minutes * MINUTE - offsetAt(after);
    return due > after ? due : due + HOUR;
  }

  const times = every === "6hours" ? [0, 6, 12, 18].map((later) => (hours % 6) + later) : [hours];
  // A week ahead always holds the next one; one day more for a time that has passed today.
  for (let day = Math.floor(local / DAY) * DAY; ; day += DAY) {
    const dayOfWeek = new Date(day).getUTCDay();
    if (every === "week" && dayOfWeek !== weekday) continue;
    if (every === "weekdays" && (dayOfWeek === 0 || dayOfWeek === 6)) continue;

    for (const hour of times) {
      const wanted = day + hour * HOUR + minutes * MINUTE;
      const [before, later] = [offsetAt(wanted - DAY), offsetAt(wanted + DAY)];
      const due = offsetAt(wanted - before) !== before && offsetAt(wanted - later) === later ? wanted - later : wanted - before;
      if (due > after) return due;
    }
  }
}
