import type { Part } from "./part";
export const lineChart: Part = {
  needs: /\b(?:(?:line|area|trend) (?:charts?|graphs?)|sparklines?|trend ?lines?|(?:weight|prices?|sales|revenue|temperature|traffic|visitors?|energy|income|spending) (?:over time|history|trends?|charts?|graphs?|curves?)|(?:charts?|graphs?) over time|(?:charts?|graphs?) (?:of|for|showing|that shows?))\b/i,
  from: "@fnando/sparkline 3008997, MIT, © 2018 Nando Vieira; Framework7 9.4.0, MIT, © 2014 Vladimir Kharlampidi; SmoothUI 4.6.0, MIT, © 2024 Eduardo Calvo",
  code: `// src/components/line-chart.tsx: one or two lines, up to 60 labels
// Adapted from @fnando/sparkline, Framework7, SmoothUI (MIT, © Nando Vieira, Vladimir Kharlampidi, Eduardo Calvo)
const INKS = ["text-field-1", "text-field-2"];
export function LineChart({ labels, lines, format = String }: { labels: string[]; lines: { name: string; values: number[] }[]; format?: (value: number) => string }) {
  const [picked, setPicked] = useState(labels.length - 1), group = useId(), at = labels[picked] ? picked : labels.length - 1;
  const all = lines.flatMap(({ values }) => values), low = Math.min(0, ...all), high = Math.max(low + 1, ...all);
  const x = (i: number) => ((i + 0.5) / labels.length) * 100, y = (value: number) => 98 - ((value - low) / (high - low)) * 90;
  if (labels.length < 2) return <p className="text-lg">The line starts with the second value.</p>;
  return (
    <div className="rounded-2xl bg-card p-6">
      <div className="flex flex-wrap gap-x-10 gap-y-2"><p className="w-full text-lg">{labels[at]}</p>
        {lines.map(({ name, values }, i) => <p key={name}><b className="block text-4xl">{format(values[at])}</b><i className={cn("mr-2 inline-block size-3 rounded-full bg-current", INKS[i])} />{name}</p>)}
      </div>
      <div className="relative my-4 flex h-64">
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="absolute size-full fill-current stroke-foreground stroke-3">
          {lines.map(({ name, values }, i) => <path key={name} vectorEffect="non-scaling-stroke" strokeDasharray={i * 6} fillOpacity={1 - i * 0.6} className={INKS[i]} d={"M" + x(0) + " " + y(0) + values.map((value, j) => "L" + x(j) + " " + y(value)).join("") + "V" + y(0) + "Z"} />)}
        </svg>
        {labels.map((label, i) => <input key={i} type="radio" name={group} aria-label={label + ": " + lines.map(({ name, values }) => name + " " + format(values[i]))} checked={i === at} onChange={() => setPicked(i)} onPointerEnter={() => setPicked(i)} className="relative grow appearance-none checked:bg-foreground/15" />)}
        {lines.map(({ name, values }, i) => <i key={name} className={cn("pointer-events-none absolute size-5 -translate-1/2 rounded-full border-3 border-foreground bg-current", INKS[i])} style={{ left: x(at) + "%", top: y(values[at]) + "%" }} />)}
      </div>
      <p className="flex justify-between"><span>{labels[0]}</span><span>{labels.at(-1)}</span></p>
    </div>
  );
}`,
};
