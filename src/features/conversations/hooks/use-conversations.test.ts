import { beforeEach, expect, it, vi } from "vitest";

import type { Doc } from "../../../../convex/_generated/dataModel";

const useQuery = vi.hoisted(() => vi.fn());
vi.mock("convex/react", () => ({ useQuery, useMutation: vi.fn() }));

import { useLiveReply } from "./use-conversations";

const message = (fields: object) => ({ _id: "m1", projectId: "p1", role: "assistant", ...fields }) as unknown as Doc<"messages">;
const steps = [{ id: "check", kind: "tool", tool: "checkBuild", status: "running", startedAt: 1 }];

beforeEach(() => useQuery.mockReset());

it("adds the live steps to a running reply, and waits for them", () => {
  const running = message({ status: "processing" });
  // Loading: undefined, so a long run is not taken for a stalled one.
  expect(useLiveReply(running)).toBeUndefined();
  useQuery.mockReturnValue({ messageId: "m1", steps, firstBuild: false });
  expect(useLiveReply(running)).toEqual({ ...running, steps });
});

it("shows an ended reply's own steps in the same render, without the live query", () => {
  const ended = message({ status: "completed", steps });
  expect(useLiveReply(ended)).toBe(ended);
  expect(useQuery).toHaveBeenLastCalledWith(expect.anything(), "skip");
  expect(useLiveReply(undefined)).toBeUndefined();
});
