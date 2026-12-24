// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { ProjectsGrid } from "./projects-grid";

vi.mock("../hooks/use-project-marks", () => ({ useProjectMarks: () => () => ({}) }));
vi.mock("./project-card", () => ({ ProjectCard: ({ project }: { project: { name: string } }) => createElement("a", null, project.name) }));

type Projects = Parameters<typeof ProjectsGrid>[0]["projects"];
/** p1 is the oldest. */
const list = (count: number) => Array.from({ length: count }, (_, i) => ({ _id: `p${i + 1}`, name: `p${i + 1}`, updatedAt: i })) as unknown as Projects;

let root: Root;
let host: HTMLElement;
const show = (count: number) => act(async () => root.render(createElement(ProjectsGrid, { projects: list(count) })));
const names = () => [...host.querySelectorAll("a")].map((card) => card.textContent);
const search = () => host.querySelector<HTMLInputElement>('[aria-label="Search projects"]');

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

it("offers search, sort and Show all from the ninth project", async () => {
  await show(8);
  expect(search()).toBeNull();
  expect(host.querySelector("button")).toBeNull();
  expect(names()).toEqual(["p8", "p7", "p6", "p5", "p4", "p3", "p2", "p1"]);

  await show(9);
  expect(search()).not.toBeNull();
  expect(host.textContent).toContain("Last edited");
  expect(host.textContent).toContain("Show all 9");
  expect(names()).toHaveLength(8);
});

it("drops a search when the list gets too short for one", async () => {
  await show(9);
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(search()!, "p3");
    search()!.dispatchEvent(new Event("input", { bubbles: true }));
  });
  expect(names()).toEqual(["p3"]);

  await show(8);
  expect(names()).toHaveLength(8);
});
