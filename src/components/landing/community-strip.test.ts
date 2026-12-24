import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";

import { CommunityStrip } from "./community-strip";

const data = vi.hoisted(() => ({ featured: undefined as object[] | undefined }));
vi.mock("convex/react", () => ({ useQuery: () => data.featured }));

const projects = (count: number, pictured = count) =>
  Array.from({ length: count }, (_, i) => ({
    _id: `p${i}`,
    title: `Project ${i}`,
    ownerName: "someone",
    previewUrl: i < pictured ? `/${i}.png` : null,
  }));
const html = (featured?: object[]) => {
  data.featured = featured;
  return renderToStaticMarkup(createElement(CommunityStrip));
};

it.each([
  ["while loading", undefined],
  ["with two projects", projects(2)],
  ["with three projects of which one has no picture", projects(3, 2)],
])("shows nothing %s", (_, featured) => {
  expect(html(featured)).toBe("");
});

it("shows three projects, so no row is short (#253)", () => {
  const markup = html(projects(5));
  expect(markup.match(/href="\/showcase\/p\d"/g)).toEqual(['href="/showcase/p0"', 'href="/showcase/p1"', 'href="/showcase/p2"']);
  expect(markup.match(/loading="lazy"/g)).toHaveLength(3);
});
