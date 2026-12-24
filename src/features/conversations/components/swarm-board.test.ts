import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import type { Doc, Id } from "../../../../convex/_generated/dataModel";
import type { SwarmTask } from "../swarm-status";
import { SwarmBoard } from "./swarm-board";

vi.mock("./agent-run", async (original) => ({ ...(await original<object>()), FileChip: ({ path, full }: { path: string; full?: boolean }) => (full ? path : path.split("/").pop()) }));
// Closed rows render nothing on the server; their contents are under test too.
vi.mock("@/components/ui/collapsible", async (original) => ({ ...(await original<object>()), CollapsibleContent: ({ children }: { children: ReactNode }) => children }));
vi.mock("convex/react", async (original) => ({ ...(await original<object>()), useMutation: () => async () => null }));
vi.mock("@/hooks/use-now", () => ({ useNow: () => 1000 }));

const message: Doc<"messages"> = {
  _id: "message" as Id<"messages">, _creationTime: 0,
  projectId: "project" as Id<"projects">, conversationId: "conversation" as Id<"conversations">,
  role: "assistant", content: "", status: "processing", mode: "swarm",
};
const worker = (selfCheck?: string): SwarmTask => ({
  _id: "row" as Id<"agentTasks">, brief: "Build the hero section with a photo.", ownedPaths: ["src/hero.tsx"],
  taskId: "hero", role: "worker", title: "Hero section", model: "Haiku 5.5",
  status: "done", steps: [], updatedAt: 1000, selfCheck,
});
const board = (tasks?: SwarmTask[], status = message.status) =>
  renderToStaticMarkup(createElement(SwarmBoard, { message: { ...message, status }, tasks }));

describe("SwarmBoard", () => {
  it("shows Planning for an empty processing orchestrator, including while workers load", () => {
    expect(board()).toContain("Loading workers…");
    expect(board([])).toContain("Planning…");
    expect(board([])).not.toContain("Starting…");
  });

  it.each([
    ["scoped-ok", "ok"], ["scoped-failed (2 in owned files)", "failed"],
    ["skipped (cost budget)", "skipped"],
  ])("shows the %s badge and preserves its explanation", (value, label) => {
    const html = board([worker(value)]);
    expect(html).toContain(`Self-check ${label}</span>`);
    expect(html).toContain(`title="${value}"`);
    expect(html).toContain(`aria-label="Worker: Hero section, Done, self-check ${label}"`);
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain("focus-visible:ring-ring");
  });

  it("shows why a worker that ended mid-check has no result, and a lead's own check", () => {
    const cut = board([{ ...worker("running"), status: "error" }]);
    expect(cut).toContain("Self-check skipped</span>");
    expect(cut).toContain("Self-check: skipped (stopped before it finished)");
    const stopped = board([{ ...worker("running"), status: "error", stoppedByUser: true }]);
    expect(stopped).toContain("Hero section, Stopped");
    expect(stopped).toContain("Self-check: skipped (stopped before it finished)");
    expect(board([{ ...worker("running"), status: "running" }])).toContain("Self-check running</span>");
    expect(board([{ ...worker("scoped-ok"), role: "sub-orchestrator" }])).toContain("Self-check ok</span>");
  });

  it.each(["queued", "running"] as const)("ticks a %s worker's clock from updatedAt before startedAt is written", (status) => {
    const html = board([{ ...worker(), status, updatedAt: 0 }]);
    // The orchestrator row shows its own clock, so the worker's makes two.
    expect(html.split('<span class="font-mono tabular-nums">0:01</span>')).toHaveLength(3);
    expect(html).toContain("0 files touched");
  });

  it("shows no clock for a finished worker that never recorded a start", () => {
    expect(board([{ ...worker(), updatedAt: 0 }]).split('<span class="font-mono tabular-nums">0:01</span>')).toHaveLength(2);
  });

  it.each([["error", "Failed writing"], ["done", "Stopped writing"]] as const)("closes the open step of a worker that ended as %s", (status, label) => {
    const step: SwarmTask["steps"][number] = { id: "s1", kind: "tool", tool: "writeFiles", status: "running", targets: ["src/hero.tsx"], startedAt: 0 };
    expect(board([{ ...worker(), status, steps: [step] }])).toContain(label);
  });

  it("shows a helper's task and its files, and none for the orchestrator", () => {
    expect(board([worker()])).toContain("Build the hero section with a photo.");
    expect(board([worker()])).toContain("src/hero.tsx");
    expect(board([])).not.toContain("Its task");
  });

  it("shows a helper the user stopped as Stopped, not as an error", () => {
    const step: SwarmTask["steps"][number] = { id: "s1", kind: "tool", tool: "writeFiles", status: "running", startedAt: 0 };
    const html = board([{ ...worker(), status: "error", stoppedByUser: true, error: "You stopped this helper.", steps: [step] }]);
    expect(html).toContain('aria-label="Worker: Hero section, Stopped"');
    expect(html).toContain("Stopped writing");
    expect(html).toContain("The step it is on still finishes.");
    expect(html).not.toContain("text-destructive\">You stopped");
  });

  it.each([
    ["running", "processing", "Stop this helper"], ["queued", "processing", "Stop this helper"], ["done", "processing", null],
    ["error", "processing", null], ["done", "completed", "Repeat or correct"], ["error", "cancelled", "Repeat or correct"],
  ] as const)("offers a %s helper of a %s run: %s", (status, parent, action) => {
    const html = board([{ ...worker(), status }], parent);
    for (const label of ["Stop this helper", "Repeat or correct"]) expect(html.includes(label)).toBe(label === action);
    // Never a button inside the row's own button.
    expect(html).not.toMatch(/<button(?:(?!<\/button>)[\s\S])*<button/);
  });

  it("leaves legacy workers without a self-check badge", () => {
    expect(board([worker()])).not.toContain("Self-check");
  });

  it("nests child workers in a named list after the lead and before direct workers", () => {
    const child = { ...worker(), parentTaskId: "lead" };
    const lead = { ...worker(), taskId: "lead", title: "Page sections", role: "sub-orchestrator" as const };
    const direct = { ...worker(), taskId: "footer", title: "Footer" };
    const html = board([lead, direct, child]);
    expect(html).toContain('aria-label="Page sections workers"');
    expect(html.indexOf("Sub-orchestrator: Page sections")).toBeLessThan(html.indexOf("Worker: Hero section"));
    expect(html.indexOf("Worker: Hero section")).toBeLessThan(html.indexOf("Worker: Footer"));
    expect(html).toContain('aria-expanded="true"');
  });

  it("renders a nested worker's full written path and drops the nested top divider", () => {
    const path = "src/components/sections/hero/deeply/nested/hero-section.tsx";
    const step = { id: "s1", kind: "tool", tool: "writeFiles", status: "done", targets: [path] } as SwarmTask["steps"][number];
    const lead = { ...worker(), taskId: "lead", title: "Page sections", role: "sub-orchestrator" as const };
    const html = board([lead, { ...worker(), parentTaskId: "lead", steps: [step] }]);
    const start = html.indexOf('aria-label="Page sections workers"');
    const nested = html.slice(start, html.indexOf("</ul>", start));
    expect(nested).toContain(path);
    expect(nested).not.toContain("border-t");
  });
});
