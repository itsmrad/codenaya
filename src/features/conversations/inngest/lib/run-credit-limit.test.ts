import { beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ query: vi.fn(), mutation: vi.fn() }));
vi.mock("@/lib/convex-client", () => ({ convex: { query: mocks.query, mutation: mocks.mutation } }));

import { runCreditLimit } from "./run-credit-limit";
import type { Id } from "../../../../../convex/_generated/dataModel";

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("CREDIT_LIMITS_ENFORCED", "true");
});

it.each(["byok", "promo"] as const)("does not read or limit %s credits", async (source) => {
  expect(await runCreditLimit("ik", "p1" as Id<"projects">, source)).toBeNull();
  expect(mocks.query).not.toHaveBeenCalled();
});

it("does not limit platform runs before enforcement is enabled", async () => {
  vi.stubEnv("CREDIT_LIMITS_ENFORCED", "");
  expect(await runCreditLimit("ik", "p1" as Id<"projects">, "platform")).toBeNull();
  expect(mocks.query).not.toHaveBeenCalled();
});

it("uses the stored project owner and the smaller remaining cap", async () => {
  mocks.query.mockResolvedValue({ ownerId: "real_owner" });
  mocks.mutation.mockResolvedValue({ platformAllowed: true, creditsLeft: 1 });
  expect(await runCreditLimit("ik", "p1" as Id<"projects">, "platform")).toBe(1);
  expect(mocks.mutation).toHaveBeenLastCalledWith(expect.anything(), { internalKey: "ik", userId: "real_owner", requireConsistentMode: true });
});
