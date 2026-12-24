import { getFunctionName } from "convex/server";
import { beforeEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ auth: vi.fn(), query: vi.fn(), mutation: vi.fn(), account: vi.fn(), entitlement: vi.fn(), dispatch: vi.fn() }));
vi.mock("@clerk/nextjs/server", () => ({ auth: mocks.auth }));
vi.mock("@/lib/convex-client", async () => {
  const { withEntitlement } = await import("@/features/ai-providers/server/active-platform.mock");
  return { convex: { query: mocks.query, mutation: withEntitlement(mocks.mutation, mocks.account, mocks.entitlement) } };
});
vi.mock("@/lib/message-processor", () => ({ DISPATCH_FAILED_ERROR: "failed", dispatchProcessMessageOrFail: mocks.dispatch }));
import { currentUsage } from "@/features/billing/credits";
import { resetRateLimits } from "@/lib/rate-limit";
import { POST as send } from "./route";
import { POST as create } from "../projects/create-with-prompt/route";
const model = { id: "model", name: "Model", vendor: "x", provider: "openrouter", providerModelId: "model", vision: true, tools: "confirmed", access: "everyone", hidden: false,
  pricing: { mode: "blended", usdPerMTok: 100 } }; // More than 20 for an ordinary step; swarm still admits exactly 20.
let left = 20;
let promo = false;
beforeEach(() => {
  vi.stubEnv("NODE_ENV", "test");
  vi.resetAllMocks(); resetRateLimits(); left = 20; promo = false;
  vi.stubEnv("CREDIT_LIMITS_ENFORCED", "true"); vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", "ik"); vi.stubEnv("OPENROUTER_API_KEY", "dummy");
  mocks.auth.mockResolvedValue({ userId: "owner" });
  mocks.account.mockImplementation(() => ({ ...currentUsage(null, Date.now()), periodUsed: 20 - left }));
  mocks.query.mockImplementation(async ref => {
    switch (getFunctionName(ref)) {
      case "swarm:isEnabled": return true;
      case "credits:getForServer": return { plan: "free", ...currentUsage(null, Date.now()), periodUsed: 20 - left };
      case "platformCatalog:getForServer": return { models: [{ ...model, access: promo ? "promo_unlimited" : "everyone" }], defaultModelId: "model", utilityModelId: "model" };
      case "system:getOwnedConversation": return { _id: "c1", projectId: "p1" };
      case "projects:conversationNeedsFirstBuildForServer": return false;

      case "promoClaims:getForServer": return { opusRunsUsed: 0 };
      default: return null;
    }
  });
  mocks.mutation.mockImplementation(async (ref, args) => getFunctionName(ref) === "projectCreate:createSeededProject" ? { projectId: "p1", conversationId: "c1", assistantMessageId: "m1" }
    : args.runModel ? { state: "started", messageId: "m1" } : { state: "idle" });
  mocks.dispatch.mockResolvedValue({ backend: "inngest" });
});
const post = (swarm: boolean, choice = "model") => new Request("http://localhost/api/test", { method: "POST", body: JSON.stringify({ conversationId: "c1", message: "Build pages", prompt: "Build pages", model: choice, ...(swarm ? { mode: "swarm" } : {}) }) });
it.each([send, create])("refuses 19-credit swarms before any side effects", async endpoint => {
  left = 19;
  const response = await endpoint(post(true, "auto"));
  expect(response.status).toBe(402);
  expect(mocks.mutation).not.toHaveBeenCalled(); expect(mocks.dispatch).not.toHaveBeenCalled();
});
it.each([send, create])("admits an otherwise eligible expensive swarm at exactly 20", async endpoint => {
  expect((await endpoint(post(true, "auto"))).status).toBe(200);
  expect(mocks.dispatch).toHaveBeenCalled();
});
it.each([send, create])("refuses platform and promo at zero before any writes", async endpoint => {
  left = 0;
  for (promo of [false, true]) {
    expect((await endpoint(post(false))).status).toBe(402);
    expect(mocks.mutation).not.toHaveBeenCalled(); expect(mocks.dispatch).not.toHaveBeenCalled();
  }
});
it.each([send, create])("production enforces zero without the development opt-in", async endpoint => {
  vi.stubEnv("NODE_ENV", "production"); vi.stubEnv("CREDIT_LIMITS_ENFORCED", ""); left = 0;
  expect((await endpoint(post(false))).status).toBe(402);
  expect(mocks.mutation).not.toHaveBeenCalled(); expect(mocks.dispatch).not.toHaveBeenCalled();
});
it.each([send, create])("honors debt, holds and retained credit availability on direct, Auto and promo sends", async endpoint => {
  for (const view of [{ platformAllowed: true, creditsLeft: 0, dayLeft: 60 }, { platformAllowed: false, creditsLeft: 20, dayLeft: 60 }]) {
    mocks.entitlement.mockReturnValue(view);
    for (const model of ["model", "auto"]) for (promo of [false, true]) {
      expect((await endpoint(post(true, model))).status).toBe(402);
      expect(mocks.mutation).not.toHaveBeenCalled(); expect(mocks.dispatch).not.toHaveBeenCalled();
    }
    resetRateLimits();
  }
  mocks.entitlement.mockReturnValue({ platformAllowed: true, creditsLeft: 20, dayLeft: 60 });
  promo = false;
  expect((await endpoint(post(true))).status).toBe(200);
});
it("a rerun that can't replace answers 409 and starts nothing", async () => {
  const replace = { messageId: "u1", checkpointId: null, lastSeenId: "m1" };
  mocks.mutation.mockResolvedValue({ state: "changed" });
  const response = await send(new Request("http://localhost/api/messages", {
    method: "POST", body: JSON.stringify({ conversationId: "c1", message: "Build pages", model: "model", mode: "swarm", replace }),
  }));
  expect([response.status, (await response.json()).code]).toEqual([409, "rerun_changed"]);
  expect(mocks.mutation).toHaveBeenCalledTimes(1);
  expect(mocks.mutation.mock.calls[0][1]).toMatchObject({ replace });
  expect(mocks.dispatch).not.toHaveBeenCalled();
});
