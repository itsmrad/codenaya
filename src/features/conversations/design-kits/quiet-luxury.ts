import { SITE_HEADER, type DesignKit } from "./kit";

export const quietLuxury: DesignKit = {
  look: "quiet luxury: one quiet ground, very large light serif, one tall photo, thin lines, almost no colour",
  asked: /\b(?:luxur(?:y|ious)|elegant|premium|high-?end|refined|exclusive|upscale)\b/gi,
  subject: /\b(?:hotels?|villas?|resorts?|spa|wine(?:ry)?|architects?|interiors?|jewel(?:le)?ry|perfume|couture|yachts?|law firm|consult(?:ing|ancy)|fine dining)\b/gi,
  site: true,
  themes: [
    { light: ["#F4EEE3", "#FBF7EF", "#221C15", "#6A5F50", "#221C15", "#F4EEE3"], fields: ["#E6DAC5", "#D9C3A0"] },
    { light: ["#EFEBE6", "#F9F7F4", "#1F1D1B", "#625D57", "#4A2C22", "#F7EFE8"], fields: ["#DDD3C7", "#C9B8A6"] },
    { light: ["#1B1611", "#262019", "#F4EEE3", "#B9AC98", "#E3C58F", "#221C15"], fields: ["#E3C58F", "#C9B8A6"] },
  ],
  modes: "one",
  fonts: { heading: ["Cormorant", [300, 400, 500]], text: ["Jost", [300, 400, 500]] },
  radius: "0rem",
  rules: [
    "Header: three columns, links left, the name in the middle in 34px serif, links right. Side padding 56px, 20px on a phone.",
    "The h1 is clamp(58px,8vw,122px), font-light, leading-[0.88], tracking-[-0.045em]. Text 18px with leading-[1.65], never bold, never in capitals.",
    "Buttons are a 1px outline that fills on hover. No icons, badges, cards, shadows or corners. 130-150px between sections.",
    "Vary: the side of the photo, one sentence alone on a page, and what the list opens (rooms, wines, projects).",
  ],
  sample: { about: "a small hotel", topic: /\b(?:hotel|villa|room|guest)/i, names: [] },
  code: `${SITE_HEADER}

// src/components/quiet-hero.tsx
export function QuietHero({ title, text, action, photo, alt }: { title: string; text: string; action: string; photo: string; alt: string }) {
  return (
    <section className="grid items-end gap-8 px-5 md:grid-cols-[5fr_7fr] md:gap-14 md:px-14">
      <div>
        <h1 className="font-display text-[clamp(58px,8vw,122px)] leading-[0.88] font-light tracking-[-0.045em] text-balance">{title}</h1>
        <p className="mt-8 mb-10 max-w-[350px] text-lg leading-[1.65] text-muted-foreground">{text}</p>
        <a href="#rooms" className="inline-block border border-foreground px-9 py-4 whitespace-nowrap transition-colors duration-300 hover:bg-foreground hover:text-background">{action}</a>
      </div>
      <img src={photo} alt={alt} className="h-[420px] w-full object-cover max-md:order-first md:h-[650px]" />
    </section>
  );
}

// src/components/room-list.tsx: the line under the pointer or focus changes the photo
export function RoomList({ title, rooms }: { title: string; rooms: { id: string; name: string; text: string; price: string; photo: string; alt: string }[] }) {
  const [current, setCurrent] = useState(rooms[0]?.id);
  const shown = rooms.find(({ id }) => id === current) ?? rooms[0];
  if (!shown) return null;
  return (
    <section id="rooms" className="grid gap-8 px-5 py-20 md:grid-cols-[7fr_5fr] md:gap-14 md:px-14 md:py-32">
      <img src={shown.photo} alt={shown.alt} className="h-[380px] w-full object-cover md:h-[640px]" />
      <div>
        <h2 className="mb-8 font-display text-[54px] leading-none font-light tracking-tight">{title}</h2>
        {rooms.map(({ id, name, text, price }) => (
          <button key={id} aria-expanded={id === shown.id} onClick={() => setCurrent(id)} onMouseEnter={() => setCurrent(id)} onFocus={() => setCurrent(id)}
            className="grid w-full grid-cols-[1fr_auto] items-baseline gap-x-4 border-t border-border py-6 text-left last:border-b">
            <span className="font-display text-[33px] leading-tight">{name}</span><span>{price}</span>
            {id === shown.id && <span className="col-span-2 mt-2 text-[17px] text-muted-foreground">{text}</span>}
          </button>
        ))}
      </div>
    </section>
  );
}

// src/components/one-sentence.tsx
export function OneSentence({ children }: { children: ReactNode }) {
  return <p className="mx-auto max-w-[1180px] px-5 py-20 text-center font-display text-[clamp(34px,4.4vw,64px)] leading-[1.12] font-light tracking-tight text-balance md:py-36">{children}</p>;
}`,
};
