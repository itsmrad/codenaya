import type { Tool } from "@inngest/agent-kit";
import { describe, expect, it, vi } from "vitest";

const convex = vi.hoisted(() => ({ query: vi.fn(), mutation: vi.fn() }));
vi.mock("@/lib/convex-client", () => ({ convex }));

import type { Id } from "../../../../../convex/_generated/dataModel";
import { WRITE_TOOLS } from "../build-check-gate";
import { MAX_RUN_INNGEST_STEPS } from "../constants";
import { isRefusedCall } from "./json-args";
import { createSupervision } from "./supervise";

const supervise = (askBefore: "deletes" | "changes" | undefined, steps = 0) => createSupervision({
  askBefore, internalKey: "ik", projectId: "p1" as Id<"projects">, messageId: "m1" as Id<"messages">,
  gate: { steps: () => steps, addSteps: vi.fn() },
});
const fake = (name: string) => ({ name, handler: vi.fn(async () => "ran") }) as unknown as Tool.Any & { handler: ReturnType<typeof vi.fn> };
const call = (tool: Tool.Any, input: object = {}) => tool.handler(input as never, { step: { run: vi.fn(), sleep: vi.fn() } } as never);

describe("createSupervision", () => {
  it("leaves every tool as it is without a choice", () => {
    const tool = fake("deleteFiles");
    expect(supervise(undefined).guard(tool)).toBe(tool);
  });

  it.each(["deletes", "changes"] as const)("never touches the tools of connected services, or those that change nothing (%s)", (askBefore) => {
    for (const name of ["supabase__apply_migration", "github__delete_repository", "readFiles", "checkBuild"]) {
      const tool = fake(name);
      expect(supervise(askBefore).guard(tool)).toBe(tool);
    }
  });

  it("at the run's step limit asks nothing, changes nothing and doesn't call it a no", async () => {
    for (const name of [...WRITE_TOOLS, "createFolder", "setEnvVarFromRef", "trySetup"].filter((tool) => tool !== "deleteFiles")) {
      const supervision = supervise("changes", MAX_RUN_INNGEST_STEPS);
      const tool = fake(name);
      const result = await call(supervision.guard(tool), { tasks: [{ title: "Pages" }] });

      expect(result).toContain("They did not say no.");
      expect(isRefusedCall({ data: result })).toBe(true);
      expect(tool.handler).not.toHaveBeenCalled();
      expect(supervision.stopped()).toBe(true);
    }
    expect(convex.mutation).not.toHaveBeenCalled();
  });

  it("lets a swarm decide to build without workers unasked", async () => {
    const supervision = supervise("changes", MAX_RUN_INNGEST_STEPS);
    expect(await call(supervision.guard(fake("delegateTasks")), { tasks: [], solo: "One small fix" })).toBe("ran");
    expect(supervision.stopped()).toBe(false);
  });
});
