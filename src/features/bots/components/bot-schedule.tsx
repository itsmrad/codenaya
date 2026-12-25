import { useState } from "react";

import { Field, FieldDescription, FieldLabel, FieldLegend, FieldSet } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";

import { type ScheduleForm, toSchedule } from "../form";
import {
  MAX_OWN_KEY_TOKENS_PER_RUN,
  MAX_RUNS_PER_BOT_PER_DAY,
  MAX_SUGGESTIONS,
  MISSES_TO_STOP_SCHEDULE,
} from "../limits";
import { useBotsOff } from "../hooks/use-bots";
import { nextRunAt, validateSchedule } from "../schedule";
import type { BotView } from "./bot-row";

const EVERY = [
  ["hour", "Every hour"],
  ["6hours", "Every 6 hours"],
  ["day", "Every day"],
  ["weekdays", "Monday to Friday"],
  ["week", "Every week"],
] as const;
/** By the server's numbers: 0 is Sunday. */
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
/** The scheduler looks every 5 minutes, so finer minutes would promise too much. */
const MINUTES = Array.from({ length: 12 }, (_, index) => String(index * 5).padStart(2, "0"));
// The platform's list can leave out UTC, which the daily cap counts in.
const ZONES = ["UTC", ...Intl.supportedValuesOf("timeZone").filter((zone) => zone !== "UTC")];

/** A due time on the schedule's own clock, wherever the reader is. */
const formatInZone = (at: number, timeZone: string) =>
  new Intl.DateTimeFormat("en-GB", {
    timeZone, weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).format(at);

const zoneName = (timeZone: string) => timeZone.replaceAll("_", " ");

const Time = ({ at, timeZone }: { at: number; timeZone: string }) => (
  <time dateTime={new Date(at).toISOString()} className="tabular-nums">
    {formatInZone(at, timeZone)}
  </time>
);

/** The schedule part of the bot editor. */
export const ScheduleFields = ({
  value,
  onChange,
  botEnabled,
  ownKey,
  creditsPerRun,
  offReason,
}: {
  value: ScheduleForm;
  onChange: (value: ScheduleForm) => void;
  botEnabled: boolean;
  ownKey: boolean;
  creditsPerRun: number;
  offReason?: string;
}) => {
  // The preview counts from the last change here: a render may not read the clock.
  const [changedAt, setChangedAt] = useState(() => Date.now());
  const off = useBotsOff();
  const set = (changes: Partial<ScheduleForm>) => {
    setChangedAt(Date.now());
    onChange({ ...value, ...changes });
  };
  const schedule = toSchedule(value);
  const next = validateSchedule(schedule) === null ? nextRunAt(schedule, changedAt) : null;
  const limit = ownKey
    ? `about ${MAX_OWN_KEY_TOKENS_PER_RUN.toLocaleString("en-US")} tokens`
    : creditsPerRun > 0 ? `about ${creditsPerRun.toLocaleString("en-US")} credits` : "its credit limit";
  const [hours, minutes] = value.time.split(":");

  return (
    <FieldSet className="gap-3">
      <FieldLegend variant="label" className="mb-2">Schedule</FieldLegend>
      {offReason && !value.on && (
        <p className="rounded-md bg-warning-surface px-3 py-2 text-sm text-warning">
          The schedule switched itself off: {offReason} Switch it on to start it again.
        </p>
      )}
      <Field orientation="horizontal">
        <Switch id="bot-schedule" checked={value.on} onCheckedChange={(on) => set({ on })} />
        <FieldLabel htmlFor="bot-schedule" className="font-normal">Start by itself on a schedule</FieldLabel>
      </Field>

      {value.on && (
        <>
          <div className="space-y-1 rounded-md border bg-well px-3 py-2.5 text-sm text-muted-foreground">
            <p className="text-foreground">
              The bot starts by itself and spends {ownKey ? "your own key's tokens" : "your credits"} with nobody
              watching.
            </p>
            <p>
              What stops it: each run ends at {limit}; it runs at most {MAX_RUNS_PER_BOT_PER_DAY} times a UTC day,
              within your daily limit; and the schedule switches off after {MISSES_TO_STOP_SCHEDULE} scheduled runs in
              a row that fail or reach a limit. Runs you stop and skipped times don&apos;t count.
            </p>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <Field>
              <FieldLabel htmlFor="schedule-every" className="font-normal">How often</FieldLabel>
              <Select value={value.every} onValueChange={(every) => set({ every: every as ScheduleForm["every"] })}>
                <SelectTrigger id="schedule-every" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent position="popper">
                  {EVERY.map(([every, label]) => (
                    <SelectItem key={every} value={every}>{label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            {value.every === "week" && (
              <Field>
                <FieldLabel htmlFor="schedule-weekday" className="font-normal">Day</FieldLabel>
                <Select value={String(value.weekday)} onValueChange={(weekday) => set({ weekday: Number(weekday) })}>
                  <SelectTrigger id="schedule-weekday" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent position="popper">
                    {WEEKDAYS.map((label, weekday) => (
                      <SelectItem key={label} value={String(weekday)}>{label}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
            )}
            {value.every === "hour" ? (
              <Field>
                <FieldLabel htmlFor="schedule-minute" className="font-normal">Minutes past the hour</FieldLabel>
                <Select value={minutes ?? ""} onValueChange={(minute) => set({ time: `${hours || "00"}:${minute}` })}>
                  <SelectTrigger id="schedule-minute" className="w-full">
                    <SelectValue placeholder="Pick the minute" />
                  </SelectTrigger>
                  <SelectContent position="popper" className="max-h-72">
                    {(!minutes || MINUTES.includes(minutes) ? MINUTES : [...MINUTES, minutes].sort()).map((minute) => (
                      <SelectItem key={minute} value={minute}>:{minute}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
            ) : (
              <Field>
                <FieldLabel htmlFor="schedule-time" className="font-normal">Time</FieldLabel>
                <Input
                  id="schedule-time"
                  type="time"
                  value={value.time}
                  onChange={(event) => set({ time: event.target.value })}
                />
              </Field>
            )}
            <Field>
              <FieldLabel htmlFor="schedule-zone" className="font-normal">Time zone</FieldLabel>
              {/* The platform's list: hundreds of entries, with type-ahead and the phone's own picker. */}
              <select
                id="schedule-zone"
                value={value.timeZone}
                onChange={(event) => set({ timeZone: event.target.value })}
                className="h-9 w-full min-w-0 rounded-md border border-input bg-background px-3 text-base shadow-xs outline-hidden focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/40 md:text-sm dark:bg-input/30"
              >
                {(ZONES.includes(value.timeZone) ? ZONES : [value.timeZone, ...ZONES]).map((zone) => (
                  <option key={zone} value={zone} className="bg-popover text-popover-foreground">
                    {zoneName(zone)}
                  </option>
                ))}
              </select>
            </Field>
          </div>

          <Field orientation="horizontal">
            <Switch
              id="schedule-suggest-only"
              checked={value.suggestOnly}
              onCheckedChange={(suggestOnly) => set({ suggestOnly })}
              aria-describedby="schedule-suggest-only-note"
            />
            <FieldLabel htmlFor="schedule-suggest-only" className="font-normal">
              Only look around and suggest what to do next
            </FieldLabel>
          </Field>
          <FieldDescription id="schedule-suggest-only-note">
            On its schedule the bot then reads the project&apos;s files, changes nothing and leaves up to {MAX_SUGGESTIONS}{" "}
            suggestions here, which you can take to a chat. Run still does its whole work.
          </FieldDescription>

          <Field orientation="horizontal">
            <Switch
              id="schedule-only-if-changed"
              checked={value.onlyIfChanged}
              onCheckedChange={(onlyIfChanged) => set({ onlyIfChanged })}
              aria-describedby="schedule-only-if-changed-note"
            />
            <FieldLabel htmlFor="schedule-only-if-changed" className="font-normal">
              Only when a file has changed since its last run
            </FieldLabel>
          </Field>
          <FieldDescription id="schedule-only-if-changed-note">
            Codenaya looks first, without a model. If nothing changed, the bot skips that time and uses no credits.
            Leave it off for a bot that watches something outside the project.
          </FieldDescription>

          {value.every === "hour" && (
            <FieldDescription>
              Every hour is more than {MAX_RUNS_PER_BOT_PER_DAY} a day, so hours late in the UTC day can be skipped.
            </FieldDescription>
          )}
          <p className="text-sm">
            {off ? (
              "Bots are turned off, so nothing starts."
            ) : !botEnabled ? (
              "The bot is off, so nothing starts until you switch it on."
            ) : (
              next !== null && (
                <>
                  Next start: <Time at={next} timeZone={value.timeZone} /> ({zoneName(value.timeZone)})
                </>
              )
            )}
          </p>
        </>
      )}
    </FieldSet>
  );
};

/** What a bot's row says about its schedule: when it next starts, or why it won't. */
export const ScheduleStatus = ({ bot }: { bot: BotView }) => {
  const { schedule, enabled } = bot;
  const off = useBotsOff();
  // Never set, or switched off by the owner: nothing to say.
  if (!schedule || (schedule.nextRunAt === undefined && !schedule.offReason)) return null;
  const { nextRunAt: next, offReason, lastSkip, timeZone } = schedule;
  // A skip that switched the schedule off has the same words; say them once.
  const skippedOff = lastSkip && lastSkip.reason === offReason;

  return (
    <div className="basis-full space-y-1 text-xs wrap-anywhere text-muted-foreground">
      {offReason ? (
        <p className="text-warning">
          Schedule switched itself off{skippedOff && <> on <Time at={lastSkip.at} timeZone={timeZone} /></>}: {offReason}{" "}
          {enabled
            ? "Edit the bot to switch the schedule back on."
            : "Switching the bot on doesn't switch the schedule on: edit the bot."}
        </p>
      ) : (
        next !== undefined && (
          <p>
            {off ? (
              "Scheduled, but bots are turned off, so nothing starts."
            ) : enabled ? (
              <>
                Next start: <Time at={next} timeZone={timeZone} /> ({zoneName(timeZone)})
                {schedule.onlyIfChanged && ", if a file has changed"}
              </>
            ) : (
              "Scheduled, but the bot is off, so nothing starts."
            )}
          </p>
        )
      )}
      {lastSkip && !skippedOff && (
        <p>
          Last skipped <Time at={lastSkip.at} timeZone={timeZone} />: {lastSkip.reason}
        </p>
      )}
    </div>
  );
};
