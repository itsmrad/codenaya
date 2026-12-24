"use client";

import { useCallback, useState, type CSSProperties, type ReactNode } from "react";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";

import { PREVIEW_ZOOM_STEPS, previewFrame, type PreviewZoom } from "../utils/preview-zoom";

const percent = (step: number) => `${step * 100}%`;

export const PreviewZoomMenu = ({
  zoom,
  disabled,
  onChange,
}: {
  zoom: PreviewZoom;
  disabled: boolean;
  onChange: (zoom: PreviewZoom) => void;
}) => {
  const label = zoom === "fit" ? "Fit" : percent(zoom);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          size="sm"
          variant={zoom === 1 ? "ghost" : "secondary"}
          className="h-8 rounded-md px-2 text-xs tabular-nums shadow-none"
          disabled={disabled}
          title="Zoom the preview"
          aria-label={`Zoom: ${label}`}
        >
          {label}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        <DropdownMenuRadioGroup
          aria-label="Zoom"
          value={String(zoom)}
          onValueChange={(value) => onChange(value === "fit" ? "fit" : Number(value))}
        >
          <DropdownMenuRadioItem value="fit">Fit to width</DropdownMenuRadioItem>
          {PREVIEW_ZOOM_STEPS.map((step) => (
            <DropdownMenuRadioItem key={step} value={String(step)}>
              {percent(step)}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
};

/**
 * The panel around the preview iframe. The app is another origin, so zoom scales
 * the frame from outside; the browser maps clicks back, so Select still hits.
 * The elements are the same at every zoom, so changing it never reloads the app.
 */
export const PreviewFrame = ({
  deviceWidth,
  zoom,
  children,
}: {
  deviceWidth: number | null;
  zoom: PreviewZoom;
  /** Renders the iframe with the size and scale it must take. */
  children: (style: CSSProperties) => ReactNode;
}) => {
  const [panel, setPanel] = useState<{ width: number; height: number } | null>(null);
  const measure = useCallback((node: HTMLDivElement) => {
    const observer = new ResizeObserver(([entry]) => setPanel(entry.contentRect));
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  // At 100% the browser lays the frame out by itself.
  const frame = zoom !== 1 && panel?.width && panel.height ? previewFrame(panel, deviceWidth, zoom) : null;

  return (
    <div
      ref={measure}
      className={cn("size-full flex bg-muted/30", frame ? "overflow-x-auto overflow-y-hidden" : "justify-center")}
    >
      <div
        // Auto margins, not centring: a frame wider than the panel must scroll to its left edge.
        className={frame ? "relative mx-auto h-full shrink-0 overflow-hidden" : "size-full flex justify-center"}
        style={frame ? { width: frame.width * frame.scale } : undefined}
      >
        {children(
          frame
            ? {
                position: "absolute",
                top: 0,
                left: 0,
                width: frame.width,
                height: frame.height,
                maxWidth: "none",
                transform: `scale(${frame.scale})`,
                transformOrigin: "0 0",
              }
            : { width: deviceWidth ?? undefined },
        )}
      </div>
    </div>
  );
};
