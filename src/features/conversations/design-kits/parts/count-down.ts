import type { Part } from "./part";

export const countDown: Part = {
  needs: /\b(?:count(?:ing|s)?[ -]?downs?|days (?:until|till|left until)|save[ -]the[ -]dates?)\b/i,
  from: "AstroWind 14e1a69, MIT, © onWidget; FlipClock.js v1.0.1, MIT, © Objective HTML, LLC",
  code: `// src/components/count-down.tsx: to: date with its zone, "2027-06-12T14:00:00+02:00"; after: what to say from then on
// Adapted from AstroWind (MIT, © onWidget) and FlipClock.js (MIT, © Objective HTML, LLC)
export function CountDown({ to, title, after }: { to: string; title: string; after: string }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => { const timer = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(timer); }, []);
  const end = new Date(to), left = Math.ceil((end.getTime() - now) / 60000);
  if (Number.isNaN(left)) return <p className="text-2xl">The day is not fixed yet.</p>;
  const tiles = { Days: Math.floor(left / 1440), Hours: Math.floor(left / 60) % 24, Minutes: left % 60 };
  return (
    <section>
      <h2 className="text-3xl font-semibold md:text-5xl">{title}</h2>
      <p className="mt-2 text-lg text-muted-foreground"><time dateTime={to}>{end.toLocaleString(undefined, { dateStyle: "full", timeStyle: "short" })}</time></p>
      {left <= 0 ? <p className="mt-8 rounded-3xl bg-field-1 px-6 py-14 text-center text-[clamp(2.5rem,9vw,5rem)] leading-none font-bold text-field-foreground">{after}</p> : (
        <div role="timer" className="mt-8 grid grid-cols-2 gap-3 text-center md:grid-cols-4 md:gap-5">
          {Object.entries(tiles).map(([unit, value]) => (
            <div key={unit} className="first:col-span-2">
              <div className="relative rounded-3xl bg-primary py-8 text-primary-foreground perspective-midrange md:py-12">
                <p key={value} className="origin-center text-[clamp(5rem,22vw,6.5rem)] leading-none font-bold tabular-nums duration-500 motion-safe:transition-transform motion-safe:starting:rotate-x-90">{value}</p>
                <span aria-hidden className="absolute inset-x-0 top-1/2 h-1 bg-background" />
              </div>
              <p className="mt-3 text-xl font-semibold">{unit}</p>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}`,
};
