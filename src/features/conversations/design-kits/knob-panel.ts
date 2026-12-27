import type { DesignKit } from "./kit";

export const knobPanel: DesignKit = {
  look: "knob panel: the front of one device: a large round dial to turn, a lit display with huge digits, faders, rocker switches and keys on one plate",
  asked: /\b(?:neumorph\w*|soft[- ]ui|knobs?|(?:rotary|round|big|large) dials?|faders?|rocker switch(?:es)?|control panel (?:look|style)|(?:like|looks like) (?:an? )?(?:device|instrument|hi-?fi|stereo|amplifier|machine|gadget|appliance)|hi-?fi|industrial design|product design style|studio equipment)\b/gi,
  subject: /\b(?:smart ?home|home automation|thermostats?|heating|radiators?|boiler|air ?con(?:ditioning|ditioner)?|(?:audio|sound|music) mixer|mixing desk|synth(?:esi[sz]er)?s?|drum machine|sequencer|equali[sz]er|light(?:ing|s)? (?:desk|control|scenes?)|dimmers?|calculators?|kiln|aquarium|terrarium|remote control|sound ?board)\b/gi,
  themes: [
    { light: ["#C5CCCB", "#EEF0EF", "#171A1B", "#454D4F", "#C2361B", "#FFFFFF"], dark: ["#101213", "#1E2224", "#F0F2F1", "#AEB8B9", "#FF7A4D", "#1A0A04"], fields: ["#F4B62C", "#E9775A", "#9BC4CF"] },
    { light: ["#F0B429", "#F7F5EF", "#1D1810", "#4E4431", "#A8321C", "#FFFFFF"], dark: ["#15120C", "#262118", "#F6F0E2", "#C2B79F", "#F5B93A", "#1C1405"], fields: ["#BFD48A", "#F0B429", "#EE8F72"] },
    { light: ["#DFA9A0", "#F8EFED", "#22130F", "#533630", "#8E2440", "#FFFFFF"], dark: ["#170F10", "#291C1E", "#F7EAE8", "#CDB0AD", "#FF9C94", "#230A0C"], fields: ["#A9D1C4", "#F08E7C", "#F7C44F"] },
  ],
  fonts: { heading: ["Doto", [900]], text: ["Barlow", [500, 600, 700]] },
  radius: "0.625rem",
  rules: [
    "One plate, almost as wide as the screen, holds all controls. The dial is the largest thing and sets the value that matters most.",
    "The display is the only large field of colour. The heading face is for digits alone.",
    "3 to 5 faders, 2 to 4 rockers, 3 to 6 keys, each with its name. The display answers every one at once.",
    "A key loads its own settings and keeps what is changed. Below the plate at most one plain list, no cards.",
    "Vary: what the dial sets, where the display sits, what the keys stand for. A calculator: display and keys fill the plate, no dial.",
  ],
  sample: { about: "the heating of a house, room by room", topic: /\b(?:heating|thermostat|smart home|rooms?)/i, names: [] },
  code: `// src/components/knob.tsx: by drag, arrow keys and, once pressed, the wheel
const TICKS = Array.from({ length: 55 }, (_, index) => index * 5 - 135);
const KEYS: Record<string, number> = { ArrowUp: 1, ArrowRight: 1, PageUp: 10, End: 1e9, ArrowDown: -1, ArrowLeft: -1, PageDown: -10, Home: -1e9 };
export type Scale = { label: string; min: number; max: number; step: number; unit: string };
export function Knob({ label, min, max, step, unit, value, onChange }: Scale & { value: number; onChange: (value: number) => void }) {
  const knob = useRef<HTMLDivElement>(null), range = max - min, turned = ((value - min) / range) * 270 - 135;
  const set = (next: number) => onChange(Number(Math.min(max, Math.max(min, Math.round(next / step) * step)).toFixed(2)));
  const aim = (event: React.PointerEvent) => {
    if (!event.buttons) return;
    const box = event.currentTarget.getBoundingClientRect(), half = box.width / 2;
    const angle = (Math.atan2(event.clientX - box.left - half, box.top + half - event.clientY) * 180) / Math.PI;
    if (event.type !== "pointermove" || Math.abs(angle - turned) < 180) set(min + ((angle + 135) / 270) * range);
  };
  // With onWheel the page would scroll along.
  useEffect(() => { knob.current!.onwheel = (event) => { if (document.activeElement === knob.current) { event.preventDefault(); set(value - Math.sign(event.deltaY) * step); } }; });
  return (
    <div ref={knob} role="slider" tabIndex={0} aria-label={label} aria-valuemin={min} aria-valuemax={max} aria-valuenow={value} aria-valuetext={value + unit} onPointerMove={aim}
      onPointerDown={(event) => { event.currentTarget.setPointerCapture(event.pointerId); aim(event); }} onKeyDown={(event) => { if (event.key in KEYS) { event.preventDefault(); set(value + KEYS[event.key] * step); } }}
      className="relative aspect-square cursor-grab max-md:mx-3 touch-none rounded-full select-none">
      <svg viewBox="-200 -200 400 400" aria-hidden className="size-full">
        {TICKS.map((tick) => <path key={tick} d="M0-153v-22" transform={"rotate(" + tick + ")"} strokeWidth="6" className={tick <= turned ? "stroke-primary" : "stroke-foreground/25"} />)}
        {[-2.36, -1.18, 0, 1.18, 2.36].map((at, index) => <text key={at} x={Math.sin(at) * 189} y={6 - Math.cos(at) * 187} textAnchor="middle" className="fill-foreground text-[19px] font-semibold">{min + (range * index) / 4}</text>)}
        <circle r="142" className="fill-foreground" /><path d="M0-142v44" transform={"rotate(" + turned + ")"} strokeWidth="14" className="stroke-card" />
      </svg>
      <i className="absolute inset-[24%] rounded-full bg-card shadow-[0_14px_30px_rgb(0_0_0/0.4)]" />
    </div>
  );
}

// src/components/controls.tsx: faders run from 0 to 100
const NAMED = "flex w-19 flex-col items-center gap-3 text-center leading-tight font-semibold";
export function Fader({ label, value, onChange }: { label: string; value: number; onChange: (value: number) => void }) {
  return (
    <label className={NAMED}>
      <span className="relative h-42 w-14 has-focus-visible:outline-3">
        <i className="absolute inset-y-0 left-[23px] w-2.5 bg-foreground/20" />
        <i style={{ height: value + "%" }} className="absolute bottom-0 left-[23px] w-2.5 bg-primary" />
        <i style={{ bottom: value * 0.78 + "%" }} className="absolute inset-x-0 grid h-[22%] items-center rounded-lg bg-foreground"><i className="h-1 bg-background" /></i>
        <input type="range" value={value} onChange={(event) => onChange(Number(event.target.value))} className="absolute size-full touch-none opacity-0 [direction:rtl] [writing-mode:vertical-lr]" />
      </span>
      {label}
    </label>
  );
}
export function Rocker({ label, on, onToggle }: { label: string; on: boolean; onToggle: () => void }) {
  return (
    <button role="switch" aria-checked={on} onClick={onToggle} className={NAMED}>
      <span aria-hidden className="grid h-28 w-18 rounded-xl bg-foreground/90 p-1.5 text-lg font-bold"><span className={cn("grid h-1/2 place-items-center rounded-lg", on ? "bg-field-1 text-field-foreground" : "self-end bg-card")}>{on ? "On" : "Off"}</span></span>
      {label}
    </button>
  );
}

// src/components/device.tsx
export type Preset = { name: string; value: number; levels: Record<string, number>; on: string[]; picture?: ReactNode };
export function Device({ dial, switches, start }: { dial: Scale; switches: string[]; start: Preset[] }) {
  const [presets, setPresets] = useState(start), [at, setAt] = useState(0);
  const { name, value, levels, on, picture } = presets[at];
  const change = (part: Partial<Preset>) => setPresets(presets.map((preset, index) => (index === at ? { ...preset, ...part } : preset)));
  return (
    <main className="relative mx-auto grid max-w-[1320px] grid-cols-1 gap-x-14 gap-y-8 rounded-3xl bg-card px-5 py-10 text-card-foreground md:grid-cols-2 md:p-10">
      {["top-4 left-4", "top-4 right-4", "bottom-4 left-4", "right-4 bottom-4"].map((place) => <i key={place} className={cn("absolute size-4 rounded-full bg-foreground/30", place)} />)}
      <section className="flex flex-col gap-3 rounded-2xl bg-field-1 p-5 text-lg font-semibold text-field-foreground md:col-start-2 md:p-7">
        <div className="flex h-16 justify-between gap-4 md:h-24"><h1 className="text-2xl leading-tight font-bold md:text-4xl">{name}</h1>{picture /* DRAW HERE: a sign of this preset in fill-field-foreground */}</div>
        <p className="flex gap-3 font-display text-[clamp(120px,15vw,232px)] leading-[0.8] font-black tracking-[-0.06em]">{value}<span className="font-sans text-5xl font-bold">{dial.unit}</span></p>
        <p className="mt-3">{Object.entries(levels).map((level) => level.join(" ")).join(", ")}</p>
        <p>{on.join(", ") || "Nothing"} on</p>
      </section>
      <div className="md:col-start-1 md:row-span-2 md:row-start-1"><Knob {...dial} value={value} onChange={(value) => change({ value })} /><p className="-mt-11 text-center text-xl font-bold">{dial.label}</p></div>
      <div className="flex flex-wrap gap-2.5 md:col-span-2">
        {presets.map((preset, index) => <button key={preset.name} aria-pressed={index === at} onClick={() => setAt(index)} className="h-17 grow basis-36 rounded-xl border border-input bg-secondary px-3 text-lg leading-tight font-bold shadow-[inset_0_-6px_0_rgb(0_0_0/0.16)] aria-pressed:bg-foreground aria-pressed:text-background">{preset.name}</button>)}
      </div>
      <div className="flex flex-wrap justify-between gap-8 md:col-start-2 md:row-start-2">
        <div className="flex grow justify-between">{Object.keys(levels).map((label) => <Fader key={label} label={label} value={levels[label]} onChange={(level) => change({ levels: { ...levels, [label]: level } })} />)}</div>
        <div className="flex grow justify-around">{switches.map((label) => <Rocker key={label} label={label} on={on.includes(label)} onToggle={() => change({ on: on.includes(label) ? on.filter((other) => other !== label) : [...on, label] })} />)}</div>
      </div>
    </main>
  );
}`,
};
