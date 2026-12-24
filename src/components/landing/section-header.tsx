"use client";

import type { ReactNode } from "react";
import { motion } from "motion/react";

import { cn } from "@/lib/utils";

/** A `+` where two grid lines cross, on the frame's left or right rail. */
export const GridCross = ({ className }: { className?: string }) => (
  <svg aria-hidden viewBox="0 0 9 9" className={cn("absolute z-10 size-[9px] text-foreground/30", className)}>
    <path d="M4.5 0v9M0 4.5h9" stroke="currentColor" strokeWidth="1" />
  </svg>
);

/** A section's plain label bar across the grid. */
export const LabelBar = ({ label }: { label: string }) => (
  <div className="relative flex h-11 items-center border-b border-border px-6 text-xs text-muted-foreground md:px-8">
    {label}
    <GridCross className="-bottom-[5px] -left-[5px]" />
    <GridCross className="-right-[5px] -bottom-[5px]" />
  </div>
);

/**
 * The top of a section: its label bar, then a headline with an optional accent
 * phrase and a one-line intro. Pages pass `as="h1"` for their title. A page
 * title never fades in: it would stay invisible until hydration. Pass `still`
 * for any other header on the first screen.
 */
export const SectionHeader = ({
  label,
  title,
  accent,
  description,
  as: Heading = "h2",
  still = Heading === "h1",
}: {
  label: string;
  title: ReactNode;
  accent?: string;
  description?: string;
  as?: "h1" | "h2";
  still?: boolean;
}) => {
  return (
    <>
      <LabelBar label={label} />
      <motion.div
        initial={still ? false : { opacity: 0, y: 8 }}
        whileInView={{ opacity: 1, y: 0 }}
        viewport={{ once: true, amount: 0.4 }}
        transition={{ duration: 0.7, ease: [0.22, 1, 0.36, 1] }}
        className="px-6 pt-14 pb-10 md:px-8 md:pt-20 md:pb-14"
      >
        <Heading
          className="max-w-3xl text-4xl font-medium leading-[1.08] tracking-[-0.03em] text-pretty text-foreground md:text-[3.25rem]"
        >
          {title} {accent && <span className="text-brand">{accent}</span>}
        </Heading>
        {description && (
          <p className="mt-5 max-w-xl text-lg leading-relaxed text-pretty text-muted-foreground">{description}</p>
        )}
      </motion.div>
    </>
  );
};
