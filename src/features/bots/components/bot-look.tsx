import { Glyph } from "@/components/glyph/glyph";
import { BOT_MARKS, type GlyphName } from "@/components/glyph/glyphs";
import { cn } from "@/lib/utils";

/** The bot's face; a missing or unknown name gets the first one. */
export const markOf = (mark: string | undefined): GlyphName =>
  BOT_MARKS.find((name) => name === mark) ?? BOT_MARKS[0];

export const BotMark = ({ mark, className }: { mark: string | undefined; className?: string }) => (
  <span className={cn("flex size-10 shrink-0 items-center justify-center rounded-md border bg-well", className)}>
    <Glyph name={markOf(mark)} size={20} />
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
