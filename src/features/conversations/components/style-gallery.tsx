import { useRef, useState } from "react";
import * as RadioGroupPrimitive from "@radix-ui/react-radio-group";
import { CheckIcon, XIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { RadioGroup } from "@/components/ui/radio-group";

import { type DesignKitName, kitsByFit } from "../design-kits";
import { KIT_NAMES, isPickableKit, kitPicture } from "../design-kits/names";

const ANY = "any";

/** Width and height hold its place while it loads. */
const Picture = ({ kit }: { kit: DesignKitName }) => (
  // eslint-disable-next-line @next/next/no-img-element -- already small and in its final size
  <img src={kitPicture(kit)} alt="" width={640} height={400} loading="lazy" decoding="async" className="block size-full object-cover" />
);

/** The design kits as pictures, those that fit `words` first. Loaded on the first open: it brings the kits along. */
export const StyleGallery = ({
  words,
  value,
  onPick,
  onClose,
}: {
  words: string;
  value?: DesignKitName;
  onPick: (kit?: DesignKitName) => void;
  onClose: () => void;
}) => {
  // In place while it is open, whatever changes behind it.
  const [kits] = useState(() => kitsByFit(words).filter(isPickableKit));
  // Arrow keys only move the choice; a click, Space or Enter also closes.
  const moving = useRef(false);
  const pick = (name?: string | null) => onPick(isPickableKit(name) ? name : undefined);

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent
        aria-describedby={undefined}
        showCloseButton={false}
        // Otherwise the Close button, which comes first, takes the focus.
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          (event.currentTarget as Element).querySelector<HTMLElement>('[role="radio"][aria-checked="true"]')?.focus();
        }}
        className="flex max-h-[85dvh] flex-col gap-0 overflow-hidden p-0 max-sm:top-auto max-sm:bottom-0 max-sm:max-w-full max-sm:translate-y-0 max-sm:rounded-b-none sm:max-w-3xl lg:max-w-5xl"
      >
        <div className="flex items-center justify-between py-2 pr-2 pl-4 sm:pl-6">
          <DialogTitle className="text-base">Pick a style</DialogTitle>
          <DialogClose asChild>
            <Button type="button" variant="ghost" size="icon" aria-label="Close" className="size-11">
              <XIcon />
            </Button>
          </DialogClose>
        </div>
        <RadioGroup
          aria-label="Style"
          value={value ?? ANY}
          onValueChange={pick}
          onKeyDownCapture={({ key, target }) => {
            moving.current = key.startsWith("Arrow");
            // Here, since the radio itself swallows Enter.
            if (key === "Enter") {
              pick((target as Element).getAttribute("value"));
              onClose();
            }
          }}
          onKeyUp={() => { moving.current = false; }}
          // The landing page scrolls smoothly by itself; here the wheel scrolls the pictures.
          data-lenis-prevent
          className="grid-cols-2 gap-x-3 gap-y-2 overflow-y-auto overscroll-contain px-4 pt-1 pb-[max(1rem,env(safe-area-inset-bottom))] sm:grid-cols-3 sm:gap-x-4 sm:px-6 sm:pb-6 lg:grid-cols-4"
        >
          {[undefined, ...kits].map((kit) => (
            <RadioGroupPrimitive.Item
              key={kit ?? ANY}
              value={kit ?? ANY}
              onClick={() => { if (!moving.current) onClose(); }}
              className="group min-w-0 rounded-lg text-left outline-none"
            >
              <span className="block aspect-[16/10] overflow-hidden rounded-lg border bg-muted ring-offset-2 ring-offset-card transition-shadow group-hover:border-foreground/40 group-focus-visible:ring-2 group-focus-visible:ring-ring group-data-[state=checked]:ring-2 group-data-[state=checked]:ring-foreground motion-reduce:transition-none">
                {kit ? <Picture kit={kit} /> : (
                  <span className="grid size-full grid-cols-2 grid-rows-2 gap-0.5">
                    {kits.slice(0, 4).map((name) => <Picture key={name} kit={name} />)}
                  </span>
                )}
              </span>
              <span className="flex h-9 items-center justify-between gap-2 text-sm font-medium">
                <span className="truncate">{kit ? KIT_NAMES[kit] : "Choose for me"}</span>
                <CheckIcon aria-hidden className="size-4 shrink-0 group-data-[state=unchecked]:hidden" />
              </span>
            </RadioGroupPrimitive.Item>
          ))}
        </RadioGroup>
      </DialogContent>
    </Dialog>
  );
};
