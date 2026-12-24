import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ query: vi.fn(), ask: vi.fn() }));
vi.mock("@/lib/convex-client", () => ({ convex: { query: mocks.query } }));
vi.mock("../../server/wait-for-answer", () => ({ createWaitForAnswer: () => mocks.ask }));

import type { Id } from "../../../../../convex/_generated/dataModel";
import { MAX_RUN_INNGEST_STEPS } from "../constants";
import { MAX_ENV_VAR_REQUESTS, createRequestEnvVarTool } from "./request-env-var";

const stepResults: unknown[] = [];
const step = {
  run: async (_id: string, fn: () => unknown) => {
    const result = await fn();
    stepResults.push(result);
    return result;
  },
};
const gate = { steps: vi.fn(() => 0), addSteps: vi.fn() };
const make = (askedBefore?: string[]) => createRequestEnvVarTool({
  projectId: "p1" as Id<"projects">, messageId: "m1" as Id<"messages">, internalKey: "ik", gate, askedBefore,
});
const call = (tool: ReturnType<typeof make>, name = "MAPS_KEY", withStep: unknown = step) =>
  tool.handler({ name, reason: "To draw the map." }, { step: withStep } as never) as Promise<string>;

beforeEach(() => {
  stepResults.length = 0;
  mocks.query.mockReset().mockResolvedValue([{ key: "OTHER", ciphertext: "sealed" }]);
  mocks.ask.mockReset().mockResolvedValue({ state: "answered", optionId: "saved", skippedSleeps: 2 });
  gate.steps.mockReset().mockReturnValue(0);
  gate.addSteps.mockReset();
});

describe("requestEnvVar", () => {
  it("asks for the name with its reason, takes no words, and says that it is set", async () => {
    expect(await call(make())).toContain("MAPS_KEY is set in this project now");
    const question = mocks.ask.mock.calls[0][1];
    expect(question).toMatchObject({ envVarName: "MAPS_KEY", detail: "To draw the map." });
    expect(question.allowText).toBeUndefined();
    expect(gate.addSteps).toHaveBeenCalledWith(2);
  });

  it("keeps only a yes or no of the project's variables in a step", async () => {
    await call(make());
    expect(stepResults).toEqual([false]);
  });

  it("doesn't ask for one that is set", async () => {
    mocks.query.mockResolvedValue([{ key: "MAPS_KEY" }]);
    expect(await call(make())).toContain("already set");
    expect(mocks.ask).not.toHaveBeenCalled();
  });

  it.each(["1KEY", "MY KEY", "VITE_STRIPE_SECRET_KEY"])("refuses the name %s", async (name) => {
    expect(await call(make(), name)).toMatch(/^Error: /);
    expect(mocks.ask).not.toHaveBeenCalled();
  });

  it("asks once for a variable the user skipped, and may still ask for another", async () => {
    mocks.ask.mockResolvedValue({ state: "answered", optionId: "skip", skippedSleeps: 0 });
    const tool = make();
    expect(await call(tool)).toContain("chose not to add");
    expect(await call(tool)).toContain("Not asked");
    await call(tool, "MAIL_KEY");
    expect(mocks.ask).toHaveBeenCalledTimes(2);
  });

  it("doesn't ask again for what an earlier round of the goal asked for, unless it is set by now", async () => {
    expect(await call(make(["MAPS_KEY"]))).toContain("Not asked: an earlier round");
    expect(mocks.ask).not.toHaveBeenCalled();
    await call(make(["MAPS_KEY"]), "MAIL_KEY");
    expect(mocks.ask).toHaveBeenCalledOnce();

    mocks.query.mockResolvedValue([{ key: "MAPS_KEY" }]);
    expect(await call(make(["MAPS_KEY"]))).toContain("already set");
  });

  it.each(["expired", "unavailable"])("asks nothing more once a request ended as %s, and doesn't call it a no", async (state) => {
    mocks.ask.mockResolvedValue({ state, skippedSleeps: 0 });
    const tool = make();
    expect(await call(tool)).toContain("That is not a no.");
    expect(await call(tool, "MAIL_KEY")).toContain("Not asked");
    expect(mocks.ask).toHaveBeenCalledOnce();
  });

  it("stops at the limit of requests, at the run's step limit and without durable steps", async () => {
    const tool = make();
    for (let i = 0; i <= MAX_ENV_VAR_REQUESTS; i++) await call(tool, `KEY_${i}`);
    expect(mocks.ask).toHaveBeenCalledTimes(MAX_ENV_VAR_REQUESTS);

    expect(await call(make(), "A_KEY", null)).toContain("Not asked");
    gate.steps.mockReturnValue(MAX_RUN_INNGEST_STEPS);
    expect(await call(make())).toContain("Not asked");
    expect(mocks.ask).toHaveBeenCalledTimes(MAX_ENV_VAR_REQUESTS);
  });
});
