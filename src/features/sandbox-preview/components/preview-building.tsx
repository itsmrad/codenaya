"use client";

import { LANDSCAPE_TITLE, LandscapePage } from "@/components/cover-landscape";
import { Glyph } from "@/components/glyph/glyph";
import { liveStepLabel } from "@/features/conversations/components/agent-run";
import { type AgentStep, writtenFilePaths } from "@/features/conversations/agent-steps";

/** Newest files shown before the rest collapse into "+N more". */
const FILE_LIMIT = 8;

/**
 * Shown in place of the preview while the agent writes a new project's first
 * build, until its own first page is there. With
 * `fixing`, it covers a broken app while its automatic fix runs (#305).
 */
export const PreviewBuilding = ({ projectId, steps, fixing = false }: { projectId: string; steps: AgentStep[]; fixing?: boolean }) => {
  const title = fixing ? "Fixing an error" : "Agents at work";
  // What this run wrote, not every project file: a new project already holds
  // the seeded starter, which isn't progress (#478).
  const paths = writtenFilePaths(steps);
  const more = paths.length - FILE_LIMIT;

  return (
    <div role="status" aria-label={title} className="size-full">
      <LandscapePage seed={projectId}>
        {fixing ? (
          <Glyph name="writing" size={40} animate className="shrink-0 text-brand-text max-md:size-8" />
        ) : (
          <Glyph name="assembling" size={80} animate className="shrink-0 text-brand-text max-md:size-14" />
        )}
        <div className="min-w-0 flex-1">
          <p className={LANDSCAPE_TITLE}>{title}</p>
          {!fixing && <p className="mt-1.5 text-[15px] leading-[22px] text-foreground">Codenaya is building your app right now.</p>}
          <p className="mt-1.5 text-[15px] leading-[22px] text-muted-foreground [overflow-wrap:anywhere]">
            {liveStepLabel(steps).replace(/…$/, "")}.{" "}
            {fixing
              ? "The preview comes back once the fix is in."
              : "The preview appears with your first page."}
          </p>
        </div>
        <ul
          aria-label="Files written so far"
          className="grid min-w-0 grid-cols-[repeat(2,minmax(0,auto))] justify-start gap-x-7 gap-y-1 font-mono text-[13px] leading-[22px] text-foreground @2xl:max-w-[45%] @2xl:pt-2.5"
        >
          {paths.slice(0, FILE_LIMIT).map((path) => (
            <li
              key={path}
              title={path}
              className="truncate animate-in fade-in-0 duration-200 motion-reduce:animate-none"
            >
              {path.slice(path.lastIndexOf("/") + 1)}
            </li>
          ))}
          {more > 0 && <li className="text-muted-foreground">+{more} more</li>}
        </ul>
      </LandscapePage>
    </div>
  );
};
