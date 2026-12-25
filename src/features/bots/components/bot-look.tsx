import { BotIcon } from "lucide-react";

import { Glyph } from "@/components/glyph/glyph";
import { BOT_MARKS, type GlyphName } from "@/components/glyph/glyphs";
import { cn } from "@/lib/utils";

export const HEADING_ID = "bots-heading";
/** The line that says bots are switched off; what can't be used while they are points to it. */
export const BOTS_OFF_ID = "bots-off";

/** Where focus goes when what had it, or would get it back, is gone. */
export const focusHeading = () => document.getElementById(HEADING_ID)?.focus();

/** After something in `place` was removed on purpose: the heading, unless the user has since gone elsewhere. */
export const focusHeadingFrom = (place: Element | null) => {
  const active = document.activeElement;
  if (!active || active === document.body || place?.contains(active)) focusHeading();
};

/** The bot's face; a missing or unknown name gets the first one. */
export const markOf = (mark: string | undefined): GlyphName =>
  BOT_MARKS.find((name) => name === mark) ?? BOT_MARKS[0];

export const BotMark = ({ mark, className }: { mark: string | undefined; className?: string }) => (
  <span className={cn("flex size-10 shrink-0 items-center justify-center rounded-md border bg-well", className)}>
    {/* No mark is a deleted bot: it must not wear another bot's face. */}
    {mark === undefined ? (
      <BotIcon className="size-5 text-muted-foreground" aria-hidden="true" />
    ) : (
      <Glyph name={markOf(mark)} size={20} />
    )}
  </span>
);

const STATUS = {
  running: { glyph: "working", word: "Running", tone: "text-brand-text" },
  completed: { glyph: "done", word: "Completed", tone: "text-success" },
  failed: { glyph: "failed", word: "Failed", tone: "text-destructive" },
  stopped: { glyph: "stopped", word: "Stopped", tone: "text-muted-foreground" },
} as const;

export const RunStatus = ({ status }: { status: keyof typeof STATUS }) => {
  const { glyph, word, tone } = STATUS[status];
  return (
    <span className={cn("inline-flex items-center gap-1.5 font-medium", tone)}>
      {/* Only a live run moves, so old marks don't replay when the list mounts. */}
      <Glyph name={glyph} animate={status === "running"} />
      {word}
    </span>
  );
};
