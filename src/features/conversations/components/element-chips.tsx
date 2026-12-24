import { CrosshairIcon } from "lucide-react";

import { cn } from "@/lib/utils";

import { type SelectedElement, elementLabel } from "../selected-elements";

/**
 * Preview elements attached to a sent message (#227). The label is page content,
 * so it only ever renders as escaped text.
 */
export const ElementChips = ({
  elements,
  className,
}: {
  elements: SelectedElement[];
  className?: string;
}) =>
  elements.length > 0 && (
    <div className={cn("flex flex-wrap gap-1.5", className)}>
      {elements.map((element, index) => (
        <div
          key={index}
          className="flex min-w-0 max-w-full items-center gap-1 rounded-md border bg-muted/50 px-2 py-1 text-xs text-muted-foreground"
        >
          <CrosshairIcon className="size-3 shrink-0" aria-hidden />
          <span className="truncate font-mono" title={element.domPath}>
            {elementLabel(element)}
          </span>
        </div>
      ))}
    </div>
  );
