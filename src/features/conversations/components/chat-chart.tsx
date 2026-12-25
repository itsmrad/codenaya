import { CodeBlock, CodeBlockCopyButton, type CustomRendererProps } from "streamdown";

import { cn } from "@/lib/utils";

import { type ChartSpec, chartTicks, chartValue, parseChart } from "../chart-spec";

/** In this order, neighbours stay apart for colour-blind readers in both modes. */
const COLORS = [
  "text-[#257de0] dark:text-[#338ced]",
  "text-[#f47230] dark:text-[#e76624]",
  "text-[#00b894] dark:text-[#00a888]",
  "text-[#f2a600] dark:text-[#d28e05]",
  "text-[#ee7fac] dark:text-[#e24d8b]",
  "text-[#008a17] dark:text-[#0aac23]",
];

// SVG units: a chart is as wide as the reply, up to a little over this.
const WIDTH = 360;
const HEIGHT = 200;
const TOP = 16;
const BOTTOM = HEIGHT - 24;
const CHAR = 6.6;

const cut = (text: string, chars: number) => (text.length > chars ? `${text.slice(0, Math.max(1, chars - 1))}…` : text);

/** A bar from the zero line at `base` to `end`, with round corners at its end only. */
const barPath = (x: number, width: number, base: number, end: number) => {
  const radius = Math.min(4, width / 2, Math.abs(end - base));
  const back = end < base ? radius : -radius;
  return `M${x},${base}V${end + back}Q${x},${end} ${x + radius},${end}H${x + width - radius}Q${x + width},${end} ${x + width},${end + back}V${base}Z`;
};

const AxisChart = ({ type, unit, labels, series }: ChartSpec) => {
  const bars = type === "bar";
  const ticks = chartTicks(series.flatMap(({ values }) => values), bars);
  const low = ticks[0];
  const high = ticks[ticks.length - 1];
  const tickLabels = ticks.map((tick) => chartValue(tick, unit, true));
  const left = Math.max(...tickLabels.map((label) => label.length)) * CHAR + 12;
  const slot = (WIDTH - left) / labels.length;
  const y = (value: number) => BOTTOM - ((value - low) / (high - low)) * (BOTTOM - TOP);
  const middle = (index: number) => left + slot * (index + 0.5);
  // Narrow slots name every second or third one; the hover text and the table name them all.
  const longest = Math.max(...labels.map((label) => label.length));
  const every = Math.ceil(((Math.min(longest, 4) + 1) * CHAR) / slot);
  const chars = Math.floor((slot * every) / CHAR) - 1;
  const barWidth = Math.min(32, (slot * 0.75) / series.length);
  const named = bars && series.length === 1 && labels.length <= 8;

  return (
    <>
      {ticks.map((tick, index) => (
        <g key={tick}>
          <line x1={left} x2={WIDTH} y1={y(tick)} y2={y(tick)} className={tick === 0 ? "stroke-muted-foreground" : "stroke-border"} />
          <text x={left - 6} y={y(tick) + 4} textAnchor="end">{tickLabels[index]}</text>
        </g>
      ))}
      {labels.map((label, index) => index % every === 0 && (
        <text key={index} x={middle(index)} y={HEIGHT - 6} textAnchor="middle">{cut(label, chars)}</text>
      ))}
      {series.map(({ values }, at) => (
        <g key={at} className={COLORS[at]}>
          {bars ? (
            values.map((value, index) => (
              <path
                key={index}
                fill="currentColor"
                d={barPath(middle(index) + (at - series.length / 2) * barWidth + 1, Math.max(1, barWidth - 2), y(0), y(value))}
              />
            ))
          ) : (
            <>
              <polyline
                points={values.map((value, index) => `${middle(index)},${y(value)}`).join(" ")}
                fill="none"
                stroke="currentColor"
                strokeWidth={2}
                strokeLinejoin="round"
                strokeLinecap="round"
              />
              {labels.length <= 12 && values.map((value, index) => (
                <circle key={index} cx={middle(index)} cy={y(value)} r={4} fill="currentColor" strokeWidth={2} className="stroke-sidebar" />
              ))}
            </>
          )}
        </g>
      ))}
      {named && series[0].values.map((value, index) => (
        <text key={index} x={middle(index)} y={y(value) + (value < 0 ? 14 : -5)} textAnchor="middle" className="fill-foreground">
          {chartValue(value, unit, true)}
        </text>
      ))}
      {/* Over the marks, so a small one is as easy to point at as a large one. */}
      {labels.map((label, index) => (
        <rect key={index} x={left + slot * index} y={0} width={slot} height={HEIGHT} fill="transparent">
          <title>{[label, ...series.map(({ name, values }) => `${name}: ${chartValue(values[index], unit)}`)].join("\n")}</title>
        </rect>
      ))}
    </>
  );
};

const PieChart = ({ unit, labels, series: [{ values }] }: ChartSpec) => {
  const total = values.reduce((sum, value) => sum + value, 0);
  const radius = HEIGHT / 2 - 4;
  const point = (share: number) => {
    const angle = share * 2 * Math.PI;
    return `${radius * Math.sin(angle)},${-radius * Math.cos(angle)}`;
  };
  return (
    <g transform={`translate(${HEIGHT / 2} ${HEIGHT / 2})`} strokeWidth={2} className="stroke-sidebar">
      {values.map((value, index) => {
        if (value === 0) return null;
        const start = values.slice(0, index).reduce((sum, before) => sum + before, 0) / total;
        const share = value / total;
        const title = <title>{`${labels[index]}: ${chartValue(value, unit)}`}</title>;
        // An arc that ends where it starts draws nothing.
        return share > 0.9999 ? (
          <circle key={index} r={radius} fill="currentColor" className={COLORS[index]}>{title}</circle>
        ) : (
          <path
            key={index}
            fill="currentColor"
            className={COLORS[index]}
            d={`M0,0L${point(start)}A${radius},${radius} 0 ${share > 0.5 ? 1 : 0} 1 ${point(start + share)}Z`}
          >
            {title}
          </path>
        );
      })}
    </g>
  );
};

/** A chart in a reply. Anything but a whole, valid one shows as the code it is. */
export const ChatChart = ({ code }: CustomRendererProps) => {
  const chart = parseChart(code);
  if (!chart) return <CodeBlock code={code} language="json"><CodeBlockCopyButton /></CodeBlock>;
  const { type, title, unit, labels, series } = chart;
  const pie = type === "pie";
  const legend = pie
    ? labels.map((label, index) => `${label}: ${chartValue(series[0].values[index], unit)}`)
    : series.length > 1 ? series.map(({ name }) => name) : [];

  return (
    <figure data-slot="chat-chart" className="relative my-4 max-w-[440px]">
      <figcaption className="mb-2 text-[13px]/5 font-semibold">{title}</figcaption>
      <div aria-hidden="true" className={cn(pie && "flex flex-wrap items-center gap-x-5 gap-y-3")}>
        <svg
          viewBox={`0 0 ${pie ? HEIGHT : WIDTH} ${HEIGHT}`}
          className={cn("block h-auto fill-muted-foreground text-[11px] tabular-nums", pie ? "w-40" : "w-full")}
        >
          {pie ? <PieChart {...chart} /> : <AxisChart {...chart} />}
        </svg>
        {legend.length > 0 && (
          <div className={cn("flex gap-x-4 gap-y-1 text-xs text-muted-foreground", pie ? "min-w-0 flex-col" : "mt-2 flex-wrap")}>
            {legend.map((text, index) => (
              <span key={index} className="flex min-w-0 items-baseline gap-1.5">
                <span className={cn("size-2 shrink-0 rounded-[2px] bg-current", COLORS[index])} />
                <span className="min-w-0">{text}</span>
              </span>
            ))}
          </div>
        )}
      </div>
      {/* Around the table: on it, Firefox still shows the caption. */}
      <div className="sr-only">
        <table>
          <caption>{title}</caption>
          <thead>
            <tr>
              <td />
              {series.map(({ name }, index) => <th key={index} scope="col">{name}</th>)}
            </tr>
          </thead>
          <tbody>
            {labels.map((label, index) => (
              <tr key={index}>
                <th scope="row">{label}</th>
                {series.map(({ values }, at) => <td key={at}>{chartValue(values[index], unit)}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </figure>
  );
};
