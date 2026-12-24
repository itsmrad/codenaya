import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { AI_PROVIDER_IDS, AI_PROVIDERS } from "@/features/ai-providers/registry";
import { AGENT_MODELS } from "@/features/conversations/agent-models";
import type { AgentStep } from "@/features/conversations/agent-steps";
import { AgentRunLog } from "@/features/conversations/components/agent-run";
import { RUN_STEPS, STREAK_SOURCE } from "./example-run";
import { streak } from "./streak";
import { YourModel } from "./your-model";

// The run diff loads from Convex; the log under test doesn't need it.
vi.mock("@/features/conversations/hooks/use-checkpoints", () => ({ useRunChanges: () => undefined }));

const file = (name: string) => readFileSync(new URL(name, import.meta.url), "utf8");
const words = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();

describe("the example run", () => {
  it("is worded like the chat's own run log", () => {
    const rows = RUN_STEPS.flatMap((beat) => [...beat.rows]);
    const steps = rows.map(
      ({ tool, label, files }, i): AgentStep => ({
        id: String(i),
        kind: tool ? "tool" : "thinking",
        tool,
        text: label,
        targets: [...files],
        status: "done",
        startedAt: 0,
      }),
    );
    // One step at a time: a longer log starts with a summary of its steps.
    const log = steps.map((step) => renderToStaticMarkup(createElement(AgentRunLog, { steps: [step], live: false })));
    expect(words(log.join(" "))).toBe(
      rows.map(({ label, files }) => [label, ...files.map((path) => path.replace("src/", ""))].join(" ")).join(" "),
    );
  });

  it("shows the file its preview runs", () => {
    expect(file("./streak.ts")).toBe(STREAK_SOURCE);
  });

  it("forgives one missed day and not two", () => {
    expect(streak([true, true, false, true])).toBe(3);
    expect(streak([true, true, false])).toBe(2);
    expect(streak([true, false, false, true])).toBe(1);
    expect(streak([])).toBe(0);
  });
});

describe("your model, your key", () => {
  it("starts on a model of the catalog", () => {
    expect(renderToStaticMarkup(createElement(YourModel)).match(/checked=""/g)).toHaveLength(1);
  });

  it("has a light for every kind of key that runs a catalog model", () => {
    const labels = new Set<string>(AGENT_MODELS.map((model) => model.label));
    const css = file("./sections.css");
    for (const id of AI_PROVIDER_IDS) {
      if (AI_PROVIDERS[id].models.some((model) => labels.has(model.label))) {
        expect(css).toContain(`[data-keys~="${id}"]:checked) [data-key="${id}"]`);
      }
    }
  });
});
