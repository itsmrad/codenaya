import { beforeEach, expect, it, vi } from "vitest";

const mutation = vi.hoisted(() => vi.fn());
vi.mock("@/lib/convex-client", () => ({ convex: { mutation } }));

import type { Id } from "../../../../../convex/_generated/dataModel";
import { createUpdateTodosTool } from "./update-todos";

const tool = createUpdateTodosTool({ internalKey: "key", messageId: "m" as Id<"messages"> });
const call = (items: object[]) => {
  const step = { run: vi.fn(async (_id: string, work: () => Promise<unknown>) => work()) };
  return { step, result: tool.handler({ items } as never, { step } as never) as Promise<string> };
};
const item = (title = "Add a form", status = "pending") => ({ title, status });

beforeEach(() => void mutation.mockReset());

it("saves the list", async () => {
  expect(await call([item("Add a form", "in_progress")]).result).toBe("The list is shown.");
  expect(mutation).toHaveBeenCalledWith(expect.anything(), {
    internalKey: "key", messageId: "m", todos: [{ title: "Add a form", status: "in_progress" }],
  });
});

it.each([
  ["too many items", Array.from({ length: 11 }, () => item())],
  ["a title too long", [item("x".repeat(81))]],
  ["two items in progress", [item("a", "in_progress"), item("b", "in_progress")]],
])("answers %s with an error, outside any step", async (_name, items) => {
  const { step, result } = call(items);
  expect(await result).toMatch(/^Error: /);
  expect(step.run).not.toHaveBeenCalled();
});

it("answers a failed save with an error instead of failing the step", async () => {
  mutation.mockRejectedValue(new Error("down"));
  vi.spyOn(console, "error").mockImplementation(() => {});
  expect(await call([item()]).result).toMatch(/^Error: /);
});
