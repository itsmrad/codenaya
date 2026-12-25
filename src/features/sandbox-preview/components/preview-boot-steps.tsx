"use client";

import { useState } from "react";

import { LANDSCAPE_TITLE, LandscapePage } from "@/components/cover-landscape";
import { Glyph } from "@/components/glyph/glyph";
import { useNow } from "@/hooks/use-now";
import { formatDuration } from "@/lib/format-duration";
import { cn } from "@/lib/utils";
import { BOOT_PHASES, type BootHistory, type BootPhase } from "@/features/sandbox-preview/utils/boot-phase";
import { lastLogLine } from "@/features/sandbox-preview/utils/last-log-line";

const STEPS: { phase: BootPhase; label: string; now: string }[] = [
  { phase: "create", label: "Create sandbox", now: "Creating the sandbox" },
  { phase: "files", label: "Write files", now: "Writing your files" },
  { phase: "install", label: "Install dependencies", now: "Installing dependencies" },
  { phase: "start", label: "Start dev server", now: "Starting the dev server" },
];

/**
 * The preview's boot (#254) on the page of the first build: what happens now in one line, and the
 * steps where that page lists its files. Elapsed time counts from mount, which is when the boot
 * starts showing.
 */
export const PreviewBootSteps = ({
  projectId,
  phase,
  history,
  log,
  firstStepLabel,
}: {
  projectId: string;
  /** The phase in progress; `null` before the first one is reported. */
  phase: BootPhase | null;
  history?: BootHistory;
  /** The boot's terminal output. */
  log: string;
  /** WebContainer boots in the page, so its first step isn't a sandbox. */
  firstStepLabel?: string;
}) => {
  const [startedAt] = useState(() => Date.now());
  const now = useNow(true);
  const key = phase ?? "create";
  const current = Math.min(BOOT_PHASES.indexOf(key), STEPS.length - 1);
  // When each phase was first seen, for the per-step times.
  const [observedMarks, setMarks] = useState<BootHistory>({});
  if (!history && observedMarks[key] === undefined)
    setMarks({ ...observedMarks, [key]: { at: now } });
  const marks = history ?? observedMarks;
  const line = lastLogLine(log);

  const stepTime = (index: number) => {
    const start = marks[STEPS[index].phase]?.at;
    const end = index === current ? now : marks[BOOT_PHASES[index + 1]]?.at;
    return start !== undefined && end !== undefined ? formatDuration(end - start) : null;
  };

  return (
    <div role="status" aria-label="Starting preview" className="size-full">
      <LandscapePage seed={projectId}>
        <Glyph name="working" size={40} animate className="shrink-0 text-brand-text max-md:size-8" />
        <div className="min-w-0 flex-1">
          <p className={LANDSCAPE_TITLE}>
            Starting your app{" "}
            <span aria-hidden="true" className="ml-1 text-[15px] leading-none font-normal tracking-normal text-muted-foreground tabular-nums">
              {formatDuration(now - (marks.create?.at ?? startedAt))}
            </span>
          </p>
          <p className="mt-1.5 text-[15px] leading-[22px] text-muted-foreground">
            {current === 0 && firstStepLabel ? firstStepLabel : STEPS[current].now}. The preview appears as soon as your app starts.
          </p>
          {/* Its row is kept, so the first line does not move the page. */}
          <p aria-hidden="true" className="mt-2 h-5 truncate font-mono text-[12.5px] leading-5 text-muted-foreground">{line}</p>
        </div>
        <ol className="grid shrink-0 gap-y-1 text-[13.5px] leading-[22px] @2xl:w-60 @2xl:pt-2.5">
          {STEPS.map((step, index) => {
            const state = index < current ? "done" : index === current ? "active" : "pending";
            return (
              <li
                key={step.phase}
                data-state={state}
                aria-current={state === "active" ? "step" : undefined}
                className={cn("flex items-center gap-2.5 text-muted-foreground", state === "active" && "font-semibold text-foreground")}
              >
                <span className="grid w-[15px] shrink-0 place-items-center">
                  {state === "done" && <Glyph name="done" size={15} className="text-success" />}
                  {state === "active" && <Glyph name="running" size={15} animate className="text-brand-text" />}
                  {state === "pending" && <Glyph name="open" size={15} />}
                </span>
                <span>
                  {index === 0 && firstStepLabel ? firstStepLabel : step.label}
                  {state === "done" && <span className="sr-only"> (done)</span>}
                  {state === "active" && <span className="sr-only"> (in progress)</span>}
                </span>
                <span aria-hidden={state === "active"} className="ml-auto font-mono text-xs font-normal text-muted-foreground tabular-nums">
                  {state !== "pending" && stepTime(index)}
                </span>
              </li>
            );
          })}
        </ol>
      </LandscapePage>
    </div>
  );
};
