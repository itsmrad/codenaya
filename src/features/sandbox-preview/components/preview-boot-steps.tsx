"use client";

import { useState } from "react";

import { LANDSCAPE_TITLE, LandscapePage } from "@/components/cover-landscape";
import { Glyph } from "@/components/glyph/glyph";
import { useNow } from "@/hooks/use-now";
import { formatDuration } from "@/lib/format-duration";
import { cn } from "@/lib/utils";
import { BOOT_PHASES, type BootHistory, type BootPhase } from "@/features/sandbox-preview/utils/boot-phase";
import { templatePicture } from "@/features/templates/template-pictures";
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
  template,
  cover,
}: {
  projectId: string;
  /** The phase in progress; `null` before the first one is reported. */
  phase: BootPhase | null;
  history?: BootHistory;
  /** The boot's terminal output. */
  log: string;
  /** WebContainer boots in the page, so its first step isn't a sandbox. */
  firstStepLabel?: string;
  /** The template this app still is, untouched: a picture of it stands in for the landscape. */
  template?: string;
  /** The last picture the agent's check took of this app; stands in the same way. */
  cover?: string;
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
  const [brokenCover, setBrokenCover] = useState<string>();
  const picture = cover !== brokenCover ? cover : undefined;
  const doing = current === 0 && firstStepLabel ? firstStepLabel : STEPS[current].now;

  const stepTime = (index: number) => {
    const start = marks[STEPS[index].phase]?.at;
    const end = index === current ? now : marks[BOOT_PHASES[index + 1]]?.at;
    return start !== undefined && end !== undefined ? formatDuration(end - start) : null;
  };

  if (template || picture) {
    return (
      <div role="status" aria-label="Starting preview" className="relative size-full overflow-hidden bg-white">
        {template ? (
          <picture>
            <source media="(max-width: 767px)" srcSet={templatePicture(template, "phone")} />
            {/* eslint-disable-next-line @next/next/no-img-element -- already small and in its final size */}
            <img src={templatePicture(template, "wide")} alt="" decoding="async" className="size-full object-cover object-top" />
          </picture>
        ) : (
          // eslint-disable-next-line @next/next/no-img-element -- Convex storage URL
          <img
            src={picture}
            // The project page can require it (COEP), as for the chat's pictures.
            crossOrigin="anonymous"
            alt=""
            decoding="async"
            onError={() => setBrokenCover(picture)}
            className="size-full object-cover object-top"
          />
        )}
        <div className="absolute inset-x-0 bottom-0 flex items-center gap-3 border-t bg-background px-5 py-3.5">
          <Glyph name="working" size={24} animate className="shrink-0 text-brand-text" />
          <p className="min-w-0 text-sm text-muted-foreground">
            <span className="font-semibold text-foreground">Starting your app. </span>
            {template
              ? "This is a picture of it. You can use it in a moment."
              : `${doing}. This is a picture from the agent's last check.`}
          </p>
          <span aria-hidden="true" className="ml-auto text-sm text-muted-foreground tabular-nums">
            {formatDuration(now - (marks.create?.at ?? startedAt))}
          </span>
        </div>
      </div>
    );
  }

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
            {doing}. The preview appears as soon as your app starts.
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
