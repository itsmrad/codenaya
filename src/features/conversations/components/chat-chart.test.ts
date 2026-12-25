// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import type { Id } from "../../../../convex/_generated/dataModel";
import { ReplyText } from "./reply-text";

vi.mock("../hooks/use-conversations", () => ({ useLiveText: () => undefined }));

const visits = {
  type: "bar", title: "Visits", unit: "%", labels: ["Mon", "Tue"],
  series: [{ name: "Web", values: [12, -5] }, { name: "App", values: [8, 0] }],
};

let root: Root;
let host: HTMLElement;
const show = async (data: unknown) => {
  const text = `Here it is.\n\n\`\`\`chart\n${typeof data === "string" ? data : JSON.stringify(data)}\n\`\`\`\n\nThat is all.`;
  await act(async () => root.render(createElement(ReplyText, {
    projectId: "p" as Id<"projects">, messageId: "m" as Id<"messages">, running: false, text,
  })));
  // The chart's own code loads with the first one.
  await act(async () => void (await import("./chat-chart")));
  expect(host.querySelector("figure, [data-streamdown=code-block]")).toBeTruthy();
};
const cells = () => [...host.querySelectorAll("figure tr")].map((row) => [...row.children].map((cell) => cell.textContent));

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

it("draws a chart in place, with its numbers in a table and no broken path", async () => {
  await show(visits);
  expect(host.querySelector("figcaption")?.textContent).toBe("Visits");
  expect(cells()).toEqual([["", "Web", "App"], ["Mon", "12%", "8%"], ["Tue", "-5%", "0%"]]);
  // Firefox shows the caption of a table that is itself visually hidden.
  expect(host.querySelector("figure table")?.parentElement?.className).toBe("sr-only");
  expect(host.querySelector("svg")?.closest("[aria-hidden=true]")).toBeTruthy();
  expect(host.querySelectorAll("figure path")).toHaveLength(4);
  expect(host.innerHTML).not.toMatch(/NaN|Infinity/);
  expect(host.textContent).toContain("That is all.");
  expect(host.querySelector("pre figure, p figure")).toBeNull();
});

it("draws a line for each series, and a slice for each value that has one", async () => {
  await show({ ...visits, type: "line" });
  expect(host.querySelectorAll("figure polyline")).toHaveLength(2);
  await act(async () => root.render(null));
  await show({ type: "pie", title: "Share", labels: ["A", "B", "C"], series: [{ name: "Users", values: [3, 1, 0] }] });
  expect(host.querySelectorAll("figure path")).toHaveLength(2);
  await act(async () => root.render(null));
  await show({ type: "pie", title: "Share", labels: ["A", "B"], series: [{ name: "Users", values: [3, 0] }] });
  expect(host.querySelectorAll("figure circle")).toHaveLength(1);
});

it("shows data it refuses as code, and markup in a name as text", async () => {
  await show({ ...visits, html: "<img src=x>" });
  expect(host.querySelector("figure")).toBeNull();
  expect(host.querySelector("[data-streamdown=code-block]")?.textContent).toContain('"html"');
  await act(async () => root.render(null));
  await show({ ...visits, title: "<img src=x onerror=alert(1)>" });
  expect(host.querySelector("figcaption")?.textContent).toBe("<img src=x onerror=alert(1)>");
  expect(host.querySelector("img")).toBeNull();
});
