import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import type { AgentStep } from "@/features/conversations/agent-steps";
import { PreviewBuilding } from "./preview-building";

const write = (id: string, tool: string, targets: string[], status: AgentStep["status"] = "done"): AgentStep => ({
  id,
  kind: "tool",
  tool,
  targets,
  status,
  startedAt: 0,
});

const render = (steps: AgentStep[], fixing?: boolean) =>
  renderToStaticMarkup(createElement(PreviewBuilding, { projectId: "p1", steps, fixing }));

// #478: the building screen shows real progress, with a calm animation.
describe("PreviewBuilding", () => {
  it("lists nothing, not even the seeded starter, before the agent writes anything", () => {
    const html = render([write("r", "readFiles", ["package.json"])]);
    expect(html).toContain('aria-label="Files written so far"');
    expect(html).not.toContain("package.json");
    expect(html).not.toContain("<li");
  });

  it("lists the files the run wrote, newest first", () => {
    const html = render([
      write("a", "writeFiles", ["src/App.tsx", "src/lib/auth.ts"]),
      write("b", "updateFile", ["src/index.css"]),
    ]);
    const order = ["src/index.css", "src/lib/auth.ts", "src/App.tsx"].map((path) => html.indexOf(`title="${path}"`));
    expect(order.every((index) => index >= 0)).toBe(true);
    expect([...order].sort((x, y) => x - y)).toEqual(order);
  });

  it("collapses past eight files into +N more", () => {
    const paths = Array.from({ length: 11 }, (_, index) => `src/f${index}.ts`);
    expect(render([write("a", "writeFiles", paths)])).toContain("+3 more");
  });

  it("moves one glyph instead of pinging, and stops for reduced motion", () => {
    const html = render([]);
    expect(html).not.toContain("animate-ping");
    expect(html).toContain("prefers-reduced-motion:no-preference");
    expect(html.match(/class="glyph-strip"/g)).toHaveLength(1);
  });

  it("ends the live step like a sentence", () => {
    const html = render([write("a", "createFiles", ["src/App.tsx"], "running")]);
    expect(html).toContain("Creating App.tsx. The preview appears with your first page");
  });

  it("says who is at work, and on what", () => {
    const html = render([]);
    expect(html).toContain('aria-label="Agents at work"');
    expect(html).toContain("Codenaya is building your app right now.");
  });

  it("says it is fixing, not building, while an automatic fix runs (#305)", () => {
    const html = render([write("a", "editFile", ["src/App.tsx"], "running")], true);
    expect(html).toContain('aria-label="Fixing an error"');
    expect(html).toContain("The preview comes back once the fix is in");
    expect(html).not.toContain("Agents at work");
  });
});
