import type { ReactNode } from "react";

import { Label } from "@/components/ui/label";
import { RadioGroupItem } from "@/components/ui/radio-group";
import { cn } from "@/lib/utils";

/**
 * One option of a radio group: a picture, then the radio with its name. The chosen one has a ring
 * of ink. With a description it lies on its side on phones, so all the options fit on one screen.
 */
export const PictureChoice = ({ id, value, label, description, children }: {
  id: string;
  value: string;
  label: string;
  description?: string;
  /** The picture. The words say what it shows. */
  children: ReactNode;
}) => (
  <Label
    htmlFor={id}
    className={cn(
      "group/choice flex cursor-pointer flex-col items-stretch gap-3.5 leading-normal font-normal has-disabled:cursor-not-allowed",
      description && "max-sm:flex-row max-sm:items-center max-sm:gap-4",
    )}
  >
    <span
      aria-hidden="true"
      className={cn("relative block aspect-16/10 shrink-0 overflow-hidden rounded-xl bg-card ring-1 ring-foreground/15 ring-offset-background transition-shadow duration-150 group-hover/choice:ring-foreground/40 group-has-data-[state=checked]/choice:ring-2 group-has-data-[state=checked]/choice:ring-foreground group-has-data-[state=checked]/choice:ring-offset-3 motion-reduce:transition-none", description && "max-sm:w-32")}
    >
      {children}
    </span>
    <span className="flex items-start gap-2.5 max-sm:gap-2">
      {/* An edge of 3:1, stronger than the shared radio's. */}
      <RadioGroupItem id={id} value={value} className="mt-0.75 border-muted-foreground" />
      <span className="space-y-1">
        <span className="block text-[15px] leading-5.5 font-medium">{label}</span>
        {description && <span className="block text-sm text-pretty text-muted-foreground">{description}</span>}
      </span>
    </span>
  </Label>
);
