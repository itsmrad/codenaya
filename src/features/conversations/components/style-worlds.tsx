import { useMemo, type CSSProperties } from "react";
import * as RadioGroupPrimitive from "@radix-ui/react-radio-group";
import { CheckIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { RadioGroup } from "@/components/ui/radio-group";
import { cn } from "@/lib/utils";

import { worldsFor, type StyleWorld } from "../design-kits/style";

const ANY = "any";
const CARDS = 4;

const CORNERS: Record<StyleWorld["corners"], number> = { sharp: 0, soft: 6, round: 14 };
const LINES: Record<StyleWorld["lines"], number> = { none: 0, thin: 1, thick: 3 };
/** How much of the main colour is in the ground. */
const GROUND: Record<StyleWorld["colours"]["strength"], number> = { soft: 14, normal: 24, strong: 100 };

const INK = "#1c1b1a";
/** Black or white, whichever is easier to see on the colour. */
const inkOn = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16));
  return r * 0.299 + g * 0.587 + b * 0.114 > 140 ? INK : "#ffffff";
};

const texture = (kind: StyleWorld["texture"], ink: string): CSSProperties => {
  const line = `color-mix(in srgb, ${ink} 14%, transparent)`;
  if (kind === "dots") return { backgroundImage: `radial-gradient(${line} 1.5px, transparent 1.5px)`, backgroundSize: "10px 10px" };
  if (kind === "grid") return { backgroundImage: `linear-gradient(${line} 1px, transparent 1px), linear-gradient(90deg, ${line} 1px, transparent 1px)`, backgroundSize: "14px 14px" };
  if (kind === "stripes") return { backgroundImage: `repeating-linear-gradient(90deg, ${line} 0 6px, transparent 6px 16px)` };
  return {};
};

/** A tiny page in the style's colours, corners, lines, depth and texture. */
const Sample = ({ colours, corners, lines, depth, texture: kind }: StyleWorld) => {
  const { main, second, strength } = colours;
  const strong = strength === "strong";
  const ink = strong ? inkOn(main) : INK;
  const border = LINES[lines] ? `${LINES[lines]}px solid ${INK}` : undefined;
  const borderRadius = CORNERS[corners];
  const boxShadow = { flat: undefined, lifted: "0 4px 10px rgb(0 0 0 / 0.18)", hard: `4px 4px 0 ${INK}` }[depth];
  const accent = second ?? (strong ? ink : main);
  return (
    <span
      aria-hidden
      className="flex h-24 w-full shrink-0 items-center gap-3 overflow-hidden px-3"
      style={{ backgroundColor: `color-mix(in srgb, ${main} ${GROUND[strength]}%, white)`, ...texture(kind, ink) }}
    >
      <span className="flex min-w-0 flex-1 flex-col items-start gap-1.5">
        <span className="h-2.5 w-4/5" style={{ backgroundColor: ink }} />
        <span className="h-1 w-full opacity-60" style={{ backgroundColor: ink }} />
        <span className="h-1 w-3/5 opacity-60" style={{ backgroundColor: ink }} />
        <span className="mt-1 h-4 w-10" style={{ backgroundColor: accent, border, borderRadius }} />
      </span>
      <span className="flex h-16 w-2/5 flex-col overflow-hidden bg-white" style={{ border, borderRadius, boxShadow }}>
        <span className="flex-1" style={{ backgroundColor: main }} />
        <span className="h-4" style={{ backgroundColor: second }} />
      </span>
    </span>
  );
};

/** Style worlds that fit `words`, drawn from data: no model call. Loaded on demand, it brings the whole list along. */
export const StyleWorlds = ({
  words,
  seed,
  passed,
  value,
  onPick,
  onPass,
}: {
  words: string;
  /** Keeps the same cards while the window is open, and gives other people others. */
  seed: string;
  /** Names of the cards they have seen and moved on from. */
  passed: readonly string[];
  /** The picked world, empty for "Choose for me". */
  value: string;
  onPick: (world: string) => void;
  onPass: (passed: string[]) => void;
}) => {
  const worlds = useMemo(() => worldsFor(words, seed, passed, CARDS), [words, seed, passed]);
  const showOthers = () => {
    const shown = worlds.map(({ name }) => name);
    const next = [...passed, ...shown];
    // They have seen them all: from the start, without the last ones.
    onPass(worldsFor(words, seed, next, CARDS).length < CARDS ? shown : next);
  };

  return (
    <div className="grid gap-3">
      <RadioGroup aria-label="Style" value={value || ANY} onValueChange={(name) => onPick(name === ANY ? "" : name)} className="grid-cols-2 gap-3">
        {[...worlds, null].map((world) => (
          <RadioGroupPrimitive.Item
            key={world?.name ?? ANY}
            value={world?.name ?? ANY}
            className={cn(
              "group flex min-w-0 flex-col overflow-hidden rounded-lg border bg-background text-left outline-none ring-offset-2 ring-offset-card transition-shadow hover:border-foreground/40 focus-visible:ring-2 focus-visible:ring-ring data-[state=checked]:border-foreground data-[state=checked]:ring-1 data-[state=checked]:ring-foreground motion-reduce:transition-none",
              !world && "col-span-2",
            )}
          >
            {world && <Sample {...world} />}
            <span className="flex min-h-11 w-full items-center justify-between gap-2 px-3 py-2 text-sm font-medium">
              <span className="min-w-0 break-words">{world?.name ?? "Choose for me"}</span>
              <CheckIcon aria-hidden className="size-4 shrink-0 group-data-[state=unchecked]:invisible" />
            </span>
          </RadioGroupPrimitive.Item>
        ))}
      </RadioGroup>
      <Button type="button" variant="outline" onClick={showOthers} className="justify-self-start max-sm:h-11">
        Show me others
      </Button>
      <p role="status" className="sr-only">{passed.length > 0 && `Now showing ${worlds.map(({ name }) => name).join(", ")}`}</p>
    </div>
  );
};
