import { Children, type ReactNode } from "react";

import { Glyph } from "@/components/glyph/glyph";
import type { GlyphName } from "@/components/glyph/glyphs";
import { Label } from "@/components/ui/label";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/utils";

/** A part of a settings page: a heading, a line about it, and its content. Space sets it apart, not a box. */
export const SettingsSection = ({ title, description, actions, children }: {
  title: string;
  description?: ReactNode;
  /** Buttons for the whole part, beside its heading, or below when they don't fit there. */
  actions?: ReactNode;
  children?: ReactNode;
}) => (
  <section className="space-y-4">
    <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
      <div className="min-w-0 flex-1 basis-64 space-y-1">
        <h2 className="text-lg font-semibold tracking-[-0.02em] sm:text-xl">{title}</h2>
        {description && <p className="max-w-prose text-[15px] text-pretty text-muted-foreground">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
    {children}
  </section>
);

/** Rows with a hairline between them. */
export const SettingsRows = ({ label, children }: {
  /** Names a list, whose rows are each in a `SettingsListItem`. */
  label?: string;
  children: ReactNode;
}) => (
  <div role={label && "list"} aria-label={label} className="divide-y divide-border border-y border-border">{children}</div>
);

/** One thing the user has, such as a key, in a named list of rows. */
export const SettingsListItem = ({ label, children }: { label?: string; children: ReactNode }) => (
  <div role="listitem" aria-label={label} className="min-w-0">{children}</div>
);

/** While a page's data is on its way. */
export const SettingsLoading = ({ children }: { children: ReactNode }) => (
  <p role="status" className="flex items-center gap-2 py-4 text-[15px] text-muted-foreground">
    <Spinner aria-hidden="true" className="size-4" />
    {children}
  </p>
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

/** Short facts in one line with dots between them. A line that wraps never starts or ends with a dot. */
export const SettingsFacts = ({ children }: { children: ReactNode }) => (
  <div className="overflow-hidden">
    <p className="-ml-4 flex flex-wrap gap-y-0.5">
      {Children.toArray(children).map((fact, index) => (
        <span key={index} className="relative min-w-0 pl-4">
          {/* In the margin, so the one before a line's first fact is cut off. */}
          <span aria-hidden="true" className="absolute left-1.5">·</span>
          {fact}
        </span>
      ))}
    </p>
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
