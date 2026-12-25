import { Glyph } from "@/components/glyph/glyph";

import { PROOF_LABELS, type ProofPoint } from "../proof-points";

/** What the run has to prove (#348). Stands where the task checklist would, never beside it. */
export const ProofPointList = ({ points, live }: { points: ProofPoint[]; live: boolean }) => (
  <ul aria-label="What this run should prove" className="mt-1 mb-2 space-y-1 text-[13.5px]/[19px]">
    {points.map(({ text, status, note }) => (
      <li key={text} className="flex items-start gap-2">
        <span aria-hidden="true" className="flex h-[19px] w-3.75 shrink-0 items-center justify-center">
          {status === "unchecked" ? (
            <span className="size-2 rounded-full border border-muted-foreground" />
          ) : (
            <Glyph name={status === "verified" ? "done" : "failed"} size={15} className={status === "verified" ? "text-success" : "text-destructive"} />
          )}
        </span>
        <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
          {text}
          {note && <span className="block text-[13px]/[18px] text-muted-foreground">{note}</span>}
        </span>
        {/* While the run goes on, "Not checked" would read as an outcome. */}
        {!(live && status === "unchecked") && <span className="shrink-0 text-[13px] text-muted-foreground">{PROOF_LABELS[status]}</span>}
      </li>
    ))}
  </ul>
);
