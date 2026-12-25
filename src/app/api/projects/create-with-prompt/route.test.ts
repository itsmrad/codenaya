import { getFunctionName } from "convex/server";
import { z } from "zod";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  mutation: vi.fn(),
  refund: vi.fn(),
  takePromoRun: vi.fn(),
  requireModelChoice: vi.fn(),
  dispatch: vi.fn(),
}));

vi.mock("@clerk/nextjs/server", () => ({ auth: mocks.auth }));
vi.mock("@/lib/convex-client", () => ({ convex: { mutation: mocks.mutation } }));
vi.mock("@/features/ai-providers/server/resolve-run-model", () => ({
  modelChoiceSchema: z.any(),
  requireModelChoice: mocks.requireModelChoice,
  takePromoRun: mocks.takePromoRun,
}));
vi.mock("@/lib/message-processor", () => ({
  DISPATCH_FAILED_ERROR: "dispatch failed",
  dispatchProcessMessageOrFail: mocks.dispatch,
}));

import { resetRateLimits } from "@/lib/rate-limit";
import { STYLE_WORLDS } from "@/features/conversations/design-kits/style";
import { NEXT_APP_STARTER } from "@/features/conversations/inngest/next-starter";
import { EXPO_STARTER } from "@/features/conversations/inngest/expo-starter";
import { TANSTACK_START_STARTER } from "@/features/conversations/inngest/tanstack-start-starter";
import { VITE_REACT_STARTER } from "@/features/conversations/inngest/vite-starter";
import { getTemplateSeedFiles } from "@/features/templates/seed-files";
import { readTemplateSource } from "@/features/templates/server/template-source";
import { EXPO_TEMPLATE, STARTER_TEMPLATE_IDS, getStarterTemplate } from "@/features/templates/templates";
import { POST } from "./route";

const post = (body: unknown) =>
  new Request("http://localhost/api/projects/create-with-prompt", {
    method: "POST",
    body: JSON.stringify({ prompt: "Build it", model: "auto", ...(body as object) }),
  });

const calledMutations = () => mocks.mutation.mock.calls.map(([ref]) => getFunctionName(ref));

beforeEach(() => {
  vi.resetAllMocks();
  resetRateLimits();
  vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", "test-key");
  mocks.auth.mockResolvedValue({ userId: "user_1", has: () => false });
  mocks.mutation.mockResolvedValue({ projectId: "p1", conversationId: "c1", assistantMessageId: "m1" });
  mocks.takePromoRun.mockResolvedValue({ promoRun: { refund: mocks.refund } });
  mocks.dispatch.mockResolvedValue(true);
  mocks.requireModelChoice.mockResolvedValue({ runModel: { kind: "auto" } });
});

describe("POST /api/projects/create-with-prompt", () => {
  it.each([["true", EXPO_STARTER], [undefined, VITE_REACT_STARTER]])("gives a phone request one starter, with EXPO_ENABLED %s", async (enabled, starter) => {
    vi.stubEnv("EXPO_ENABLED", enabled);
    expect((await POST(post({ prompt: "Build a mobile app for tracking habits" }))).status).toBe(200);
    expect(mocks.mutation.mock.calls[0][1].files).toEqual(starter);
  });

  it.each([
    [{ prompt: "Build a dashboard" }, VITE_REACT_STARTER],
    [{ prompt: "Use Next.js for a dashboard" }, NEXT_APP_STARTER],
    [{ prompt: "Build a dashboard", framework: "next" }, NEXT_APP_STARTER],
    [{ prompt: "Use Next.js", framework: "vite" }, VITE_REACT_STARTER],
    [{ prompt: "Use TanStack Start for a dashboard" }, TANSTACK_START_STARTER],
    [{ prompt: "TanStack Start or Next.js, your pick" }, TANSTACK_START_STARTER],
    [{ prompt: "Build a dashboard", framework: "tanstack-start" }, TANSTACK_START_STARTER],
    [{ prompt: "Use TanStack Start", framework: "next" }, NEXT_APP_STARTER],
    [{ prompt: "Use TanStack Query for a dashboard" }, VITE_REACT_STARTER],
  ])("writes the whole project in one Convex call, with the starter for %j", async (body, starter) => {
    const res = await POST(post(body));

    expect(res.status).toBe(200);
    // Was 12 to 15 calls in series.
    expect(calledMutations()).toEqual(["projectCreate:createSeededProject"]);
    expect(mocks.mutation.mock.calls[0][1]).toMatchObject({
      files: starter,
      message: { content: body.prompt, runModel: { kind: "auto" } },
      nameSource: "generated",
    });
    expect(mocks.dispatch).toHaveBeenCalledWith(
      expect.objectContaining({ projectId: "p1", conversationId: "c1", messageId: "m1" }),
    );
  });

  it("refuses a prompt that holds a key, and says where the key goes", async () => {
    const res = await POST(post({ prompt: `Use this: sk_live_${"a1B2".repeat(6)}` }));

    expect(res.status).toBe(422);
    expect((await res.json()).error).toBe(
      "This prompt holds a key. Take it out, create the project, then add the key under Environment variables or connect the service under Integrations.",
    );
    expect(mocks.mutation).not.toHaveBeenCalled();
  });

  it("keeps the picked design kit", async () => {
    expect((await POST(post({ designKit: "arcade" }))).status).toBe(200);
    expect(mocks.mutation.mock.calls[0][1]).toMatchObject({ designKit: "arcade" });
  });

  it("keeps the picked style world, and only one from the list", async () => {
    const picked = { name: STYLE_WORLDS[0].name, seed: "k3" };
    expect((await POST(post({ styleWorld: picked }))).status).toBe(200);
    expect(mocks.mutation.mock.calls[0][1]).toMatchObject({ styleWorld: picked });
    for (const styleWorld of [{ name: "no such style", seed: "k3" }, { ...picked, seed: "x".repeat(17) }, picked.name, null]) {
      mocks.mutation.mockClear();
      expect((await POST(post({ styleWorld }))).status).toBe(200);
      expect(mocks.mutation.mock.calls[0][1]).not.toHaveProperty("styleWorld");
    }
  });

  it("sends the pictures on, for a model that reads them", async () => {
    expect((await POST(post({ images: ["s1", "s2"] }))).status).toBe(200);
    expect(mocks.requireModelChoice).toHaveBeenCalledWith(expect.objectContaining({ withImages: true }));
    expect(mocks.mutation.mock.calls[0][1].message).toMatchObject({ images: ["s1", "s2"] });
  });

  it("refuses more pictures than a message can have", async () => {
    expect((await POST(post({ images: ["1", "2", "3", "4", "5"] }))).status).toBe(400);
    expect(mocks.mutation).not.toHaveBeenCalled();
  });

  it.each([undefined, "no-such-kit", "toString", null, 15])("builds without a picked kit when its name is %j", async (designKit) => {
    expect((await POST(post({ designKit }))).status).toBe(200);
    expect(mocks.mutation.mock.calls[0][1]).not.toHaveProperty("designKit");
  });

  it.each(["invalid", "Next", null, 15])("rejects invalid framework %j before creating a project", async (framework) => {
    const res = await POST(post({ framework }));
    expect(res.status).toBe(400);
    expect(mocks.mutation).not.toHaveBeenCalled();
    expect(mocks.dispatch).not.toHaveBeenCalled();
  });

  it.each(STARTER_TEMPLATE_IDS)("seeds the %s template with no message, run or promo run (#362)", async (templateId) => {
    const res = await POST(post({ templateId }));

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ projectId: "p1" });
    expect(calledMutations()).toEqual(["projectCreate:createSeededProject"]);
    const args = mocks.mutation.mock.calls[0][1];
    expect(args).not.toHaveProperty("message");
    expect(args.files).toEqual(
      getTemplateSeedFiles(getStarterTemplate(templateId)!, await readTemplateSource(templateId)),
    );
    expect(mocks.requireModelChoice).not.toHaveBeenCalled();
    expect(mocks.takePromoRun).not.toHaveBeenCalled();
    expect(mocks.dispatch).not.toHaveBeenCalled();
  });

  it("starts the Expo template from Expo's starter with a run, and refuses it while Expo is off (#345)", async () => {
    vi.stubEnv("EXPO_ENABLED", undefined);
    const body = { templateId: EXPO_TEMPLATE.id, prompt: EXPO_TEMPLATE.prompt };
    expect((await POST(post(body))).status).toBe(400);
    expect(mocks.mutation).not.toHaveBeenCalled();

    vi.stubEnv("EXPO_ENABLED", "true");
    expect((await POST(post(body))).status).toBe(200);
    expect(mocks.mutation.mock.calls[0][1]).toMatchObject({ projectName: "expo-app", source: "template", files: EXPO_STARTER });
    expect(mocks.dispatch).toHaveBeenCalledTimes(1);
  });

  it("answers 502 when an instant template can't be written", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    mocks.mutation.mockRejectedValue(new Error("Convex down"));

    const res = await POST(post({ templateId: "admin-crud" }));

    expect(res.status).toBe(502);
    expect(await res.json()).toMatchObject({ code: "seed_failed" });
    expect(mocks.dispatch).not.toHaveBeenCalled();
  });

  it("gives the promo run back when the write fails", async () => {
    mocks.mutation.mockRejectedValue(new Error("Convex down"));

    await expect(POST(post({}))).rejects.toThrow("Convex down");

    expect(mocks.refund).toHaveBeenCalledTimes(1);
    expect(mocks.dispatch).not.toHaveBeenCalled();
  });

  it("returns the project when dispatch fails, and gives the promo run back", async () => {
    mocks.dispatch.mockResolvedValue(null);

    const res = await POST(post({}));

    expect(res.status).toBe(502);
    expect(await res.json()).toMatchObject({ code: "dispatch_failed", projectId: "p1" });
    expect(mocks.refund).toHaveBeenCalledTimes(1);
  });
});
