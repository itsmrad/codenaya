import { describe, expect, it } from "vitest";

import type { AgentStep } from "@/features/conversations/agent-steps";

import { importEdges, kindOf, nodeFinder, runActivity, visibleEdges, visibleNodes, type MapFile } from "./graph";

const files = (paths: string[]) => paths.map((path): MapFile => ({ path, kind: kindOf(path)! }));
const step = (tool: string, targets: string[], status: AgentStep["status"] = "done"): AgentStep =>
  ({ id: `${tool}-${targets}`, kind: "tool", tool, targets, status, startedAt: 1 });

describe("the app map (#353)", () => {
  it.each([
    ["src/App.tsx", "page"], ["src/main.tsx", "page"], ["src/pages/Home.tsx", "page"], ["app/shop/page.tsx", "page"],
    ["src/pages/home/components/Hero.tsx", "component"], ["src/components/Header.tsx", "component"],
    ["src/lib/api.ts", "data"], ["src/data/menu.json", "data"],
    ["package.json", null], ["vite.config.ts", null], ["src/vite-env.d.ts", null], ["src/App.test.tsx", null], [".eslintrc.js", null], ["README.md", null],
  ])("%s is %s", (path, kind) => {
    expect(kindOf(path)).toBe(kind);
  });

  it("reads relative, @/ and .js imports, and leaves out packages, comments and missing files", () => {
    const paths = new Set(["src/App.tsx", "src/pages/Home.tsx", "src/lib/api.ts", "src/lib/index.ts", "src/data/menu.json"]);
    expect(importEdges([
      { path: "src/App.tsx", content: 'import React from "react";\nimport Home from "./pages/Home";\n// import x from "./lib/api";\nimport "./gone";' },
      { path: "src/pages/Home.tsx", content: 'import { get } from "../lib/api.js";\nexport * from "@/lib";\nimport menu from "@/data/menu.json";\nimport { a } from "../lib/api";' },
    ], paths)).toEqual([
      { from: "src/App.tsx", to: "src/pages/Home.tsx" },
      { from: "src/pages/Home.tsx", to: "src/lib/api.ts" },
      { from: "src/pages/Home.tsx", to: "src/lib/index.ts" },
      { from: "src/pages/Home.tsx", to: "src/data/menu.json" },
    ]);
  });

  const large = files([
    "src/App.tsx",
    ...Array.from({ length: 20 }, (_, i) => `src/components/ui/c${i}.tsx`),
    "src/components/Header.tsx",
    "src/lib/api.ts",
  ]);

  it("shows every file of a small app, and closes the large folders of a large one", () => {
    expect(visibleNodes(large, new Set())).toHaveLength(large.length);
    const nodes = visibleNodes(large, new Set(), 10);
    expect(nodes.map(({ path }) => path)).toEqual(["src/App.tsx", "src/components/Header.tsx", "src/components/ui", "src/lib/api.ts"]);
    expect(nodes[2]).toEqual({ path: "src/components/ui", kind: "component", depth: 0, folder: { files: 20, open: false } });
  });

  it("opens a folder in place", () => {
    const nodes = visibleNodes(large, new Set(["src/components/ui"]), 10);
    expect(nodes).toHaveLength(24);
    expect(nodes.find(({ path }) => path === "src/components/ui/c3.tsx")).toEqual({ path: "src/components/ui/c3.tsx", kind: "component", depth: 1 });
    expect(nodes.find(({ folder }) => folder)?.folder?.open).toBe(true);
  });

  it("joins the lines of a closed folder", () => {
    const nodeFor = nodeFinder(visibleNodes(large, new Set(), 10));
    expect(visibleEdges([
      { from: "src/App.tsx", to: "src/components/ui/c1.tsx" },
      { from: "src/App.tsx", to: "src/components/ui/c2.tsx" },
      { from: "src/components/ui/c1.tsx", to: "src/components/ui/c2.tsx" },
      { from: "src/components/ui/c1.tsx", to: "src/lib/api.ts" },
    ], nodeFor)).toEqual([
      { from: "src/App.tsx", to: "src/components/ui" },
      { from: "src/components/ui", to: "src/lib/api.ts" },
    ]);
  });

  it("marks what a run reads and writes, on the closed folder too", () => {
    const nodeFor = nodeFinder(visibleNodes(large, new Set(), 10));
    const steps = [
      step("readFiles", ["src/lib/api.ts"]),
      step("editFile", ["src/components/ui/c1.tsx"]),
      step("editFile", ["src/components/Header.tsx"], "error"),
      step("readFiles", ["src/components/ui/c2.tsx", "src/App.tsx"]),
    ];
    // The earlier read is over; the latest one still shows.
    expect([...runActivity(steps, nodeFor)]).toEqual([["src/components/ui", "changed"], ["src/App.tsx", "read"]]);
    expect([...runActivity([...steps, step("writeFiles", ["src/App.tsx", "src/new.ts"], "running")], nodeFor)])
      .toEqual([["src/components/ui", "changed"], ["src/App.tsx", "writing"]]);
    // A rename names the old path and the new name.
    expect([...runActivity([step("renameFile", ["src/lib/old.ts", "api.ts"])], nodeFor)]).toEqual([["src/lib/api.ts", "changed"]]);
  });
});
