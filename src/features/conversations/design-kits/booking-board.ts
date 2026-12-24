import type { DesignKit } from "./kit";

export const bookingBoard: DesignKit = {
  look: "booking board: the whole page in one strong colour, every place is a row of hours drawn like the place itself, free hours are bright round marks to press, a dark bar at the bottom finishes the booking",
  asked: /\b(?:colou?r-?drenched|one strong colou?r)\b/gi,
  subject: /\b(?:bookings?|reservations?|appointments?|(?:tennis|padel|squash|badminton|sports?) (?:courts?|club)|meeting rooms?|desk booking|time ?slots?|calendars?|rotas?|shift (?:plan(?:ner)?|schedule)|scheduling|availability)\b/gi,
  themes: [
    { light: ["#B53F21", "#933015", "#FFFFFF", "#FFFBF9", "#E3F53F", "#1F0A04"], fields: ["#E3F53F"] },
    { light: ["#971A45", "#741032", "#FFFFFF", "#FFF7FA", "#FFD84A", "#260410"], fields: ["#FFD84A"] },
    { light: ["#FFC02E", "#F2A900", "#1C1403", "#3F3008", "#A81E17", "#FFFFFF"], fields: ["#FFC02E"] },
  ],
  modes: "one",
  fonts: { heading: ["Familjen Grotesk", [400, 500, 600, 700]] },
  radius: "1.125rem",
  rules: [
    "Page: min-h-dvh, px-5 md:px-12, no cards and no white panels: lines and text stand straight on the colour. Small name on top, then the h1 at the left and seven days at the right.",
    "The h1 is clamp(40px,5.4vw,78px) font-semibold leading-[0.95] tracking-[-0.055em] and counts what is free on the picked day.",
    "A row is 104px in a 3px line with 18px corners: free hours are 30px round marks in the accent, taken ones a darker block with a name, your own the opposite of the ground. A picked mark grows.",
    "The bar at the bottom is always there and runs from edge to edge, outside the page's padding: before a choice it says how it works, after it the place, day, hour and price with one pill button, then that it is done and how to undo it.",
    "On phones one place at a time, its hours in two columns, each with the time written out.",
    "Vary: the lines of the place (a court, a table plan, a chair, a boat), the shape of a free mark, hours or half hours.",
  ],
  sample: { about: "a sports club's courts", topic: /\b(?:court|tennis|padel|club)/i, names: [] },
  code: `// src/components/day-picker.tsx
export function DayPicker({ days, picked, onPick }: { days: { id: string; short: string; date: number; name: string }[]; picked: string; onPick: (id: string) => void }) {
  return (
    <div className="-mx-1.5 flex gap-0.5 md:mx-0 md:gap-1.5">
      {days.map(({ id, short, date, name }) => <button key={id} aria-pressed={id === picked} aria-label={name + " " + date} onClick={() => onPick(id)} className="min-w-0 flex-1 rounded-[14px] py-2.5 text-[15px] leading-tight hover:bg-card aria-pressed:bg-foreground aria-pressed:text-background md:w-[68px] md:flex-none md:text-base">{short}<b className="block text-[22px] font-semibold tracking-tight md:text-[26px]">{date}</b></button>)}
    </div>
  );
}

// src/components/booking-board.tsx: taken holds "place hour" and a name, "You" for the user's own
type Place = { id: string; name: string; about: string };
export type Slot = { place: string; hour: number };
const clock = (hour: number) => hour + ":00";
export function BookingBoard({ places, hours, taken, picked, onPick }: { places: Place[]; hours: number[]; taken: Record<string, string>; picked: Slot | null; onPick: (slot: Slot) => void }) {
  const [shown, setShown] = useState(places[0].id);
  return (
    <section>
      <div className="mb-4 grid grid-cols-2 gap-2 md:hidden">{places.map(({ id, name }) => <button key={id} aria-pressed={id === shown} onClick={() => setShown(id)} className="h-[52px] rounded-[14px] border-2 border-foreground/60 font-semibold aria-pressed:border-foreground aria-pressed:bg-foreground aria-pressed:text-background">{name}</button>)}</div>
      <div className="flex pl-[150px] max-md:hidden">{hours.map((hour) => <span key={hour} className="min-w-0 flex-1 pb-2.5 text-center text-[17px] font-semibold">{hour}</span>)}</div>
      {places.map(({ id: place, name, about }) => (
        <div key={place} className={cn("items-center md:mb-3 md:flex", place === shown ? "block" : "hidden")}>
          <h2 className="w-[150px] shrink-0 pr-4 text-[23px] leading-tight font-semibold tracking-tight max-md:sr-only">{name}<small className="block text-base font-medium tracking-normal">{about}</small></h2>
          <div className="relative grid min-w-0 flex-1 grid-cols-2 overflow-hidden rounded-[18px] border-3 border-foreground md:flex md:h-[104px]">
            <svg viewBox="0 0 1000 104" preserveAspectRatio="none" aria-hidden="true" className="absolute inset-0 size-full fill-none stroke-foreground/35 max-md:hidden" strokeWidth="3">
              {/* DRAW HERE the lines of this place seen from above: at most 4, straight, each from one edge to the other (a net, a centre line), vectorEffect="non-scaling-stroke" on each; no loose shapes, the round marks lie on top. No such lines there: remove the svg */}
            </svg>
            {hours.map((hour) => {
              const who = taken[place + " " + hour], on = picked?.place === place && picked.hour === hour;
              const cell = "relative flex min-h-[58px] min-w-0 items-center justify-between gap-2 border-r-2 border-b-2 border-foreground/40 px-4 text-base max-md:even:border-r-0 md:flex-1 md:justify-center md:border-0 md:px-0 md:text-[15px]";
              if (who) return <div key={hour} className={cell}><span className="text-[19px] font-semibold md:sr-only">{clock(hour)}</span><span className={cn("truncate font-semibold md:absolute md:inset-x-[5px] md:inset-y-[18px] md:grid md:place-items-center md:rounded-[9px] md:px-1 md:text-center md:leading-tight md:whitespace-normal", who === "You" ? "max-md:underline md:bg-foreground md:text-background" : "md:bg-card")}>{who}</span></div>;
              return <button key={hour} aria-pressed={on} aria-label={name + " at " + clock(hour) + ", free"} onClick={() => onPick({ place, hour })} className={cn(cell, "group aria-pressed:max-md:bg-card")}><span className="text-[19px] font-semibold md:hidden">{clock(hour)}</span><i aria-hidden className="size-[30px] rounded-full bg-primary transition duration-150 group-hover:scale-125 group-aria-pressed:scale-125 md:group-aria-pressed:scale-[1.8]" /></button>;
            })}
          </div>
        </div>
      ))}
    </section>
  );
}

// src/components/booking-bar.tsx: title and text say how it works, what is picked, or that it is done
export function BookingBar({ title, text, action, onAction }: { title: string; text: string; action?: string; onAction: () => void }) {
  return (
    <div aria-live="polite" className="sticky bottom-0 mt-auto flex min-h-[90px] items-center gap-4 bg-field-foreground px-5 py-4 text-white md:px-12">
      <p className="min-w-0 flex-1 text-lg leading-tight font-medium tracking-tight md:text-[23px]">{title}<small className="mt-1 block text-[15px] tracking-normal text-white/80 md:text-[17px]">{text}</small></p>
      {action && <button onClick={onAction} className="h-[54px] shrink-0 rounded-full bg-field-1 px-6 text-lg font-bold whitespace-nowrap text-field-foreground transition hover:-translate-y-0.5 md:px-8">{action}</button>}
    </div>
  );
}`,
};
