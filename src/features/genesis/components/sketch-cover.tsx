"use client";

import type { CSSProperties } from "react";

import { cn } from "@/lib/utils";
import { foregroundFor } from "@/features/projects/theme";
import { type Sketch, sketchSchema } from "../sketch";

/** Faces every device has: a sketch loads nothing. */
const FONTS: Record<Sketch["font"], string> = {
  sans: "ui-sans-serif, system-ui, sans-serif",
  serif: "ui-serif, Georgia, serif",
  rounded: "ui-rounded, 'Hiragino Maru Gothic ProN', system-ui, sans-serif",
  mono: "ui-monospace, Menlo, monospace",
};

/** By number of items, so that no row ends in a hole; in two columns an odd last box takes the whole row. */
const WIDE_COLUMNS = ["", "", "", "@2xl:grid-cols-3 @2xl:*:last:col-span-1", "@3xl:grid-cols-4"];

type Section = Sketch["sections"][number];

const BOX = "min-w-0 rounded-xl bg-(--sketch-surface) p-4";
const TITLE = "text-[15px] leading-5 font-semibold [overflow-wrap:anywhere]";
const TEXT = "mt-1 text-[13px] leading-5 [overflow-wrap:anywhere]";

const Heading = ({ children }: { children: string }) => <p className="mb-3 text-lg font-semibold">{children}</p>;

const Rows = ({ section }: { section: Section }) => (
  <div>
    <Heading>{section.title}</Heading>
    <div className="divide-y divide-(--sketch-line) border-y border-(--sketch-line)">
      {section.items.map((item, index) => (
        <div key={index} className="flex min-w-0 items-center gap-3 py-3">
          <span className="size-4 shrink-0 rounded-full border-2 border-(--sketch-accent)" />
          <div className="min-w-0">
            <p className={TITLE}>{item.title}</p>
            <p className={TEXT}>{item.text}</p>
          </div>
        </div>
      ))}
    </div>
  </div>
);

const Boxes = ({ section, picture = false }: { section: Section; picture?: boolean }) => (
  <div>
    <Heading>{section.title}</Heading>
    <div className={cn("grid grid-cols-1 gap-3 @sm:grid-cols-2", section.items.length % 2 === 1 && "@sm:*:last:col-span-2", WIDE_COLUMNS[section.items.length])}>
      {section.items.map((item, index) => (
        <div key={index} className={BOX}>
          {picture && <div className="mb-3 h-28 rounded-lg @2xl:h-36 bg-(--sketch-tint)" />}
          <p className={TITLE}>{item.title}</p>
          <p className={TEXT}>{item.text}</p>
        </div>
      ))}
    </div>
  </div>
);

const SketchPage = ({ sketch }: { sketch: Sketch }) => {
  const [first, ...rest] = sketch.sections;
  const side = sketch.layout === "dashboard";
  const menu = (
    <div className={side ? "flex flex-wrap gap-x-5 gap-y-1 @2xl:w-40 @2xl:shrink-0 @2xl:flex-col @2xl:gap-4" : "flex min-w-0 flex-wrap gap-x-5 gap-y-1"}>
      {sketch.menu.map((page, index) => (
        <span key={index} className={cn("min-w-0 [overflow-wrap:anywhere]", index === 0 && "font-semibold")}>{page}</span>
      ))}
    </div>
  );
  const action = (
    <span className="inline-block w-fit shrink-0 rounded-lg bg-(--sketch-accent) px-4 py-2 text-sm font-semibold text-(--sketch-on-accent)">{sketch.action}</span>
  );
  return (
    <div
      style={{
        "--sketch-surface": sketch.surface,
        "--sketch-accent": sketch.accent,
        "--sketch-on-accent": foregroundFor(sketch.accent),
        "--sketch-line": `color-mix(in srgb, ${sketch.text} 16%, transparent)`,
        "--sketch-tint": `color-mix(in srgb, ${sketch.accent} 22%, ${sketch.background})`,
        background: sketch.background,
        color: sketch.text,
        fontFamily: FONTS[sketch.font],
      } as CSSProperties}
      className="@container min-h-full text-sm"
    >
      <div className="mx-auto flex max-w-5xl flex-col gap-8 px-5 py-6 @2xl:px-10 @2xl:py-8">
        <div className="flex flex-wrap items-center justify-between gap-x-8 gap-y-3">
          <p className="min-w-0 text-base font-bold [overflow-wrap:anywhere]">{sketch.name}</p>
          {!side && menu}
        </div>
        <div className={side ? "flex flex-col gap-8 @2xl:flex-row" : "flex flex-col gap-8"}>
          {side && menu}
          <div className="flex min-w-0 flex-1 flex-col gap-8">
            {sketch.layout === "site" ? (
              <div className="flex flex-col gap-4 py-6 @2xl:py-12">
                <p className="max-w-2xl text-3xl leading-tight font-bold text-balance @2xl:text-5xl">{sketch.headline}</p>
                <p className="max-w-xl text-base">{sketch.intro}</p>
                {action}
              </div>
            ) : (
              <div className="flex flex-wrap items-end justify-between gap-4">
                <div className="min-w-0">
                  <p className="text-2xl leading-tight font-bold [overflow-wrap:anywhere]">{sketch.headline}</p>
                  <p className="mt-1">{sketch.intro}</p>
                </div>
                {action}
              </div>
            )}
            {sketch.layout === "list" ? <Rows section={first} /> : <Boxes section={first} picture={sketch.layout === "shop"} />}
            {rest.map((section, index) =>
              side || sketch.layout === "list" ? <Rows key={index} section={section} /> : <Boxes key={index} section={section} />)}
          </div>
        </div>
      </div>
    </div>
  );
};

/**
 * A new app's sketch, over the build card until the app itself shows (#347). The bar never
 * leaves, so nobody takes it for the app; screen readers get the bar only. The words are a
 * model's and are drawn as text, after the same check that ran before they were stored.
 */
export default function SketchCover({ content, step }: { content: unknown; step: string }) {
  const { data: sketch } = sketchSchema.safeParse(content);
  if (!sketch) return null;
  return (
    <div className="absolute inset-0 flex flex-col bg-background motion-safe:animate-in motion-safe:fade-in-0 motion-safe:duration-300">
      <div role="status" aria-label="Sketch" className="shrink-0 border-b border-border px-5 py-3 text-sm">
        <p className="font-medium text-foreground">Sketch, not your app yet. Codenaya is building the real one.</p>
        <p className="mt-0.5 truncate text-muted-foreground">{step}</p>
      </div>
      <div aria-hidden="true" inert className="min-h-0 flex-1 overflow-hidden">
        <SketchPage sketch={sketch} />
      </div>
    </div>
  );
}
