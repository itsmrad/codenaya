import { describe, expect, it } from "vitest";

import { chartTicks, chartValue, parseChart } from "./chart-spec";

const bar = { type: "bar", title: "Visits", labels: ["Mon", "Tue"], series: [{ name: "Web", values: [3, 5] }] };
const pie = { ...bar, type: "pie" };
const parse = (value: unknown) => parseChart(JSON.stringify(value));

describe("parseChart", () => {
  it.each(["bar", "line", "pie"])("reads a %s chart", (type) => {
    expect(parse({ ...bar, type })).toEqual({ ...bar, type });
  });

  it.each<[string, unknown]>([
    ["an unknown type", { ...bar, type: "radar" }],
    ["an unknown field", { ...bar, html: "<script>alert(1)</script>" }],
    ["an unknown field in a series", { ...bar, series: [{ ...bar.series[0], color: "url(x)" }] }],
    ["no title", { ...bar, title: " " }],
    ["a value too few", { ...bar, series: [{ name: "Web", values: [3] }] }],
    ["a value that is text", { ...bar, series: [{ name: "Web", values: [3, "5"] }] }],
    ["a missing value", { ...bar, series: [{ name: "Web", values: [3, null] }] }],
    ["too many series", { ...bar, series: Array(5).fill(bar.series[0]) }],
    ["too many labels", { ...bar, labels: Array(25).fill("x"), series: [{ name: "Web", values: Array(25).fill(1) }] }],
    ["a line of one point", { ...bar, type: "line", labels: ["Mon"], series: [{ name: "Web", values: [1] }] }],
    ["a pie of two series", { ...pie, series: [bar.series[0], bar.series[0]] }],
    ["a pie with a negative slice", { ...pie, series: [{ name: "Web", values: [3, -1] }] }],
    ["an empty pie", { ...pie, series: [{ name: "Web", values: [0, 0] }] }],
    ["a list", [bar]],
    ["nothing", null],
  ])("refuses %s", (_, value) => expect(parse(value)).toBeNull());

  it("refuses what is no JSON, a number without end, and a very long block", () => {
    expect(parseChart('{"type":"bar"')).toBeNull();
    expect(parseChart(JSON.stringify(bar).replace("5]", "1e999]"))).toBeNull();
    expect(parseChart(JSON.stringify(bar) + " ".repeat(10_000))).toBeNull();
  });
});

it.each<[number[], boolean, number[]]>([
  [[3, 18], true, [0, 5, 10, 15, 20]],
  [[-4, 6], true, [-5, 0, 5, 10]],
  [[1000, 1010], false, [1000, 1005, 1010]],
  [[0, 0], true, [0, 1]],
  [[0.1, 0.3], true, [0, 0.1, 0.2, 0.3]],
  [[7, 7], false, [0, 2, 4, 6, 8]],
])("ticks for %j", (values, fromZero, expected) => {
  const ticks = chartTicks(values, fromZero);
  expect(ticks[0]).toBeLessThanOrEqual(Math.min(...values));
  expect(ticks.at(-1)).toBeGreaterThanOrEqual(Math.max(...values));
  if (values[1] !== 0) expect(ticks).toEqual(expected);
  else expect(ticks[0]).toBe(0);
});

it("writes a value with its unit", () => {
  expect([chartValue(-1200, "$"), chartValue(45, "%"), chartValue(12, "days"), chartValue(1_250_000, undefined, true)])
    .toEqual(["-$1,200", "45%", "12 days", "1.25M"]);
});
