import { useState } from "react";
import dynamic from "next/dynamic";
import { PaletteIcon } from "lucide-react";

import { cn } from "@/lib/utils";

import type { DesignKitName } from "../design-kits";
import { KIT_NAMES, kitPicture } from "../design-kits/names";

const StyleGallery = dynamic(() => import("./style-gallery").then((mod) => mod.StyleGallery), { ssr: false });

/** Opens the style gallery and shows what was picked there; "Choose for me" in it clears the pick. */
export const StyleButton = ({
  value,
  onValueChange,
  words,
  disabled,
  className,
}: {
  value?: DesignKitName;
  onValueChange: (kit?: DesignKitName) => void;
  /** What the user has typed so far: the gallery starts with the styles that fit it. */
  words: string;
  disabled?: boolean;
  className?: string;
}) => {
  const [open, setOpen] = useState(false);
  const name = value && KIT_NAMES[value];

  return (
    <>
      <button
        type="button"
        data-style-button
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={name ? `Style: ${name}` : "Style"}
        disabled={disabled}
        onClick={() => setOpen(true)}
        className={cn("flex items-center", className)}
      >
        {name ? (
          // eslint-disable-next-line @next/next/no-img-element -- the gallery's own picture, already loaded
          <img src={kitPicture(value)} alt="" width={29} height={18} className="h-4.5 w-7.25 shrink-0 rounded-[3px] object-cover" />
        ) : (
          <PaletteIcon aria-hidden className="size-4 shrink-0" />
        )}
        <span className="truncate">{name ?? "Style"}</span>
      </button>
      {open && <StyleGallery words={words} value={value} onPick={onValueChange} onClose={() => setOpen(false)} />}
    </>
  );
};
