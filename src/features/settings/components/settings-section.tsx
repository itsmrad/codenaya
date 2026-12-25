import type { ReactNode } from "react";

import { Glyph } from "@/components/glyph/glyph";
import type { GlyphName } from "@/components/glyph/glyphs";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";

/** A part of a settings page: a heading, a line about it, and its content. Space sets it apart, not a box. */
export const SettingsSection = ({ title, description, children }: {
  title: string;
  description?: ReactNode;
  children?: ReactNode;
}) => (
  <section className="space-y-4">
    <div className="space-y-1">
      <h2 className="text-lg font-semibold tracking-[-0.02em] sm:text-xl">{title}</h2>
      {description && <p className="max-w-prose text-[15px] text-pretty text-muted-foreground">{description}</p>}
    </div>
    {children}
  </section>
);

/** Rows with a hairline between them. */
export const SettingsRows = ({ children }: { children: ReactNode }) => (
  <div className="divide-y divide-border border-y border-border">{children}</div>
);

/** A name and a line of help, with its control on the right, or below when it doesn't fit there. */
export const SettingsRow = ({ label, htmlFor, help, children }: {
  label: ReactNode;
  /** The id of the row's one control, so its name works as its label. */
  htmlFor?: string;
  help?: ReactNode;
  children?: ReactNode;
}) => (
  <div className="flex flex-wrap items-center gap-x-6 gap-y-3 py-4">
    <div className="min-w-0 flex-1 basis-52 space-y-1">
      {htmlFor ? (
        <Label htmlFor={htmlFor} className="cursor-pointer text-[15px] leading-5">{label}</Label>
      ) : (
        <p className="text-[15px] leading-5 font-medium">{label}</p>
      )}
      {help && <div className="text-sm text-pretty text-muted-foreground">{help}</div>}
    </div>
    {children && <div className="flex shrink-0 flex-wrap items-center gap-2">{children}</div>}
  </div>
);

/** A row's switch: an edge of 3:1 by day when off, and 44 px to touch. */
export const SETTINGS_SWITCH =
  "relative after:absolute after:-inset-x-1.5 after:-inset-y-3.5 data-[state=unchecked]:bg-foreground/50 dark:data-[state=unchecked]:bg-foreground/20";

const STATUS = {
  running: { glyph: "running", color: "text-brand-text" },
  waiting: { glyph: "waiting", color: "text-warning" },
  done: { glyph: "done", color: "text-success" },
  failed: { glyph: "failed", color: "text-destructive" },
} satisfies Record<string, { glyph: GlyphName; color: string }>;

/** A state in its glyph and words, as on the dashboard's projects. */
export const SettingsStatus = ({ state, className, children }: {
  state: keyof typeof STATUS;
  className?: string;
  children: ReactNode;
}) => (
  <span className={cn("flex items-start gap-1.5 text-sm", STATUS[state].color, className)}>
    <Glyph name={STATUS[state].glyph} size={15} animate={state === "running"} className="mt-0.5 shrink-0" />
    <span className="min-w-0">{children}</span>
  </span>
);
