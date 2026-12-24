import { z } from "zod";

/** The language of the fenced block a chart is written in. */
export const CHART_LANGUAGE = "chart";
export const MAX_CHART_LABELS = 24;
export const MAX_CHART_SERIES = 4;
/** More slices than this can't be told apart. */
export const MAX_PIE_SLICES = 6;
const MAX_CHART_CHARS = 10_000;

const name = (max: number) => z.string().trim().min(1).max(max);

const chartSpec = z
  .strictObject({
    type: z.enum(["bar", "line", "pie"]),
    title: name(120),
    unit: name(12).optional(),
    labels: z.array(name(60)).min(1).max(MAX_CHART_LABELS),
    series: z
      .array(z.strictObject({ name: name(60), values: z.array(z.number().min(-1e15).max(1e15)) }))
      .min(1)
      .max(MAX_CHART_SERIES),
  })
  .refine(({ labels, series }) => series.every(({ values }) => values.length === labels.length))
  .refine(({ type, labels }) => type !== "line" || labels.length > 1)
  .refine(({ type, labels, series: [{ values }, second] }) =>
    type !== "pie" ||
    (!second && labels.length <= MAX_PIE_SLICES && values.every((value) => value >= 0) && values.some((value) => value > 0)));

export type ChartSpec = z.infer<typeof chartSpec>;

/** The chart a block describes, or null for anything that isn't exactly one. */
export const parseChart = (code: string): ChartSpec | null => {
  if (code.length > MAX_CHART_CHARS) return null;
  try {
    return chartSpec.safeParse(JSON.parse(code)).data ?? null;
  } catch {
    return null;
  }
};

/** Round steps from below the lowest value to above the highest, about four of them. */
export const chartTicks = (values: number[], fromZero: boolean) => {
  let low = Math.min(...values, ...(fromZero ? [0] : []));
  let high = Math.max(...values, ...(fromZero ? [0] : []));
  if (low === high) [low, high] = low === 0 ? [0, 1] : [Math.min(low, 0), Math.max(high, 0)];
  const rough = (high - low) / 4;
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = power * ([1, 2, 5].find((size) => size * power >= rough) ?? 10);
  const first = Math.floor(low / step);
  const count = Math.ceil(high / step) - first;
  return Array.from({ length: count + 1 }, (_, index) => Number(((first + index) * step).toPrecision(12)));
};

/** A value as people read it, e.g. "$1,200", "45%" or "12 days". */
export const chartValue = (value: number, unit?: string, compact = false) => {
  const sign = value < 0 ? "-" : "";
  const number = Math.abs(value).toLocaleString("en-US", compact ? { notation: "compact", maximumSignificantDigits: 4 } : { maximumSignificantDigits: 12 });
  if (!unit) return sign + number;
  if (/^\p{Sc}$/u.test(unit)) return sign + unit + number;
  return `${sign}${number}${unit === "%" ? "" : " "}${unit}`;
};
