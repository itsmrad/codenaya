import { ChevronRightIcon } from "lucide-react";
import { useState } from "react";

import { Glyph } from "@/components/glyph/glyph";
import { Button } from "@/components/ui/button";

import { useChatSendBlock, useQueueChatMessage } from "../hooks/use-queue-chat-message";
import { MAX_PICTURED_RUNS, PROOF_LABELS, type ProofPoint, fixPointMessage } from "../proof-points";

const FixPoint = ({ projectId, point }: { projectId: string; point: ProofPoint }) => {
  const queueChatMessage = useQueueChatMessage();
  const blocked = useChatSendBlock(projectId) !== null;
  // Stays on until the new reply shows, or a second click would send again.
  const [sent, setSent] = useState(false);
  return (
    <Button
      type="button"
      size="sm"
      variant="outline"
      className="mt-1.5 h-7 rounded-sm px-2.5 text-xs max-md:h-11 pointer-coarse:h-11"
      aria-label={`Fix this one: ${point.text}`}
      disabled={blocked || sent}
      onClick={() => queueChatMessage({ projectId, text: fixPointMessage(point), onSent: () => setSent(true) })}
    >
      Fix this one
    </Button>
  );
};

/** The steps and the picture behind a result. The steps' words are the agent's: text, never markup. */
const Evidence = ({ point: { text, steps = [], changed, pictureGone }, pictureUrl }: { point: ProofPoint; pictureUrl?: string | null }) => (
  <details className="group/proof mt-0.5 text-[13px]/[19px] text-muted-foreground">
    <summary className="flex w-fit cursor-pointer list-none items-center gap-1 rounded-sm outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring max-md:min-h-11 pointer-coarse:min-h-11 [&::-webkit-details-marker]:hidden">
      How it was checked<span className="sr-only">: {text}</span>
      <ChevronRightIcon className="size-3.5 transition-transform group-open/proof:rotate-90 motion-reduce:transition-none" aria-hidden />
    </summary>
    <ol className="mt-1 list-decimal space-y-0.5 pl-5 [overflow-wrap:anywhere]">
      {steps.map((step, index) => <li key={index}>{step}</li>)}
    </ol>
    {changed && <p className="mt-1">The agent changed these steps after the first try.</p>}
    {pictureUrl && (
      <a href={pictureUrl} target="_blank" rel="noreferrer" className="mt-2 inline-block rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring">
        {/* eslint-disable-next-line @next/next/no-img-element -- Convex storage URL */}
        <img
          src={pictureUrl}
          // As with the other pictures of a chat: the WebContainer preview's page blocks plain cross-origin images.
          crossOrigin="anonymous"
          alt={`The app after the last step for: ${text}`}
          loading="lazy"
          className="h-32 w-auto max-w-full rounded-md border"
        />
      </a>
    )}
    {pictureUrl && <p className="mt-1">This picture goes once {MAX_PICTURED_RUNS} newer runs of this project have pictures.</p>}
    {pictureGone && <p className="mt-1">The picture is gone. Only the newest {MAX_PICTURED_RUNS} runs with pictures keep theirs.</p>}
  </details>
);

interface ProofPointListProps {
  points: ProofPoint[];
  live: boolean;
  /** One per point, null where there is none or it is no longer kept. */
  pictureUrls?: (string | null)[];
  /** Set where a failed point can be sent back to the agent. */
  fixIn?: string;
  /** The points were tried in the app. */
  tried?: boolean;
}

/** What the run has to prove (#348), and after it the receipt. Stands where the task checklist would, never beside it. */
export const ProofPointList = ({ points, live, pictureUrls = [], fixIn, tried = true }: ProofPointListProps) => (
  <div className="mt-1 mb-2">
    <ul aria-label={live ? "What this run should prove" : "What this run proved"} className="space-y-1.5 text-[13.5px]/[19px]">
      {points.map((point, index) => {
        const { text, status, note, steps } = point;
        return (
          <li key={text} className="flex items-start gap-2">
            <span aria-hidden="true" className="flex h-[19px] w-3.75 shrink-0 items-center justify-center">
              {status === "unchecked" ? (
                <span className="size-2 rounded-full border border-muted-foreground" />
              ) : (
                <Glyph name={status === "verified" ? "done" : "failed"} size={15} className={status === "verified" ? "text-success" : "text-destructive"} />
              )}
            </span>
            <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
              {text}
              {note && <p className="text-[13px]/[18px] text-muted-foreground">{note}</p>}
              {!live && steps && steps.length > 0 && <Evidence point={point} pictureUrl={pictureUrls[index]} />}
              {!live && fixIn && status === "failed" && <FixPoint projectId={fixIn} point={point} />}
            </div>
            {/* While the run goes on, "Not checked" would read as an outcome. */}
            {!(live && status === "unchecked") && <span className="shrink-0 text-[13px] text-muted-foreground">{PROOF_LABELS[status]}</span>}
          </li>
        );
      })}
    </ul>
    {!live && !tried && <p className="mt-2 text-[13px]/[19px] text-muted-foreground">This run ended before its points were tried in the app.</p>}
    {!live && points.some(({ steps }) => steps?.length) && (
      <p className="mt-2 text-[13px]/[19px] text-muted-foreground">The agent chose the steps. Codenaya tried them and gave the results.</p>
    )}
  </div>
);
