import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  generateObject: vi.fn(),
  query: vi.fn(),
}));

vi.mock("@clerk/nextjs/server", () => ({ auth: mocks.auth }));
vi.mock("ai", () => ({ generateObject: mocks.generateObject }));
vi.mock("@/lib/convex-client", async () => {
  const { withEnvPlatform } = await import("@/features/ai-providers/server/active-platform.mock");
  return { convex: { query: withEnvPlatform(mocks.query), mutation: vi.fn() } };
});

import { AI_NOT_CONFIGURED_MESSAGE } from "@/features/conversations/failed-run-reply";
import {
  ENHANCE_PROMPT_RATE_LIMIT,
  resetRateLimits,
} from "@/lib/rate-limit";

import { STYLE_GUIDE } from "@/features/conversations/design-style";
import { fakeTimeoutSignal, neverAnswers } from "../model-timeout.mock";
import { POST } from "./route";

const post = (body: unknown) =>
  POST(
    new Request("http://localhost/api/enhance-prompt", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  );

const SPEC = {
  summary: "A todo app for individuals to track daily tasks.",
  pages: ["Tasks: the list of todos", "Settings: theme"],
  features: ["Add, edit and delete tasks", "Mark tasks done"],
  style: {
    userWords: [] as string[],
    direction: "Paper ledger: a daily list people tick off",
    lightColors: "paper #faf8f3, ink #1c1a17, brick #a3402a",
    darkColors: "charcoal #161514, paper #f1eee7, brick #e08a70",
    type: "Newsreader for headings, Public Sans for the rest",
    shape: "2px radius, 1px rules, dense rows",
    icons: "thin line icons",
    signature: "a tally mark for every finished task",
  },
  data: "Tasks stored per user",
};

describe("POST /api/enhance-prompt", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.unstubAllEnvs();
    resetRateLimits();
    vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", "internal");
    // Explicit, so a NEXT_PUBLIC_AI_PROVIDER in the shell can't change the provider.
    vi.stubEnv("NEXT_PUBLIC_AI_PROVIDER", "openrouter");
    vi.stubEnv("OPENROUTER_API_KEY", "sk-or-test");
    mocks.auth.mockResolvedValue({ userId: "user_1" });
    // No default key of their own: the platform model runs.
    mocks.query.mockResolvedValue(null);
    mocks.generateObject.mockResolvedValue({ object: SPEC });
  });

  it("returns 401 when signed out", async () => {
    mocks.auth.mockResolvedValue({ userId: null });

    const res = await post({ prompt: "todo app" });

    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: "Unauthorized" });
    expect(mocks.generateObject).not.toHaveBeenCalled();
  });

  it("returns a 503 JSON error when OpenRouter is not configured", async () => {
    vi.stubEnv("OPENROUTER_API_KEY", "");

    const res = await post({ prompt: "todo app" });

    expect(res.status).toBe(503);
    expect((await res.json()).code).toBe("ai_not_configured");
    expect(mocks.generateObject).not.toHaveBeenCalled();
  });

  it.each([401, 402, 403])("says that Codenaya's AI is unavailable when the provider refuses its key (%i)", async (statusCode) => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    mocks.generateObject.mockRejectedValue(Object.assign(new Error("Key limit of $5 exceeded for sk-or-test"), { statusCode }));

    const res = await post({ prompt: "todo app" });

    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: AI_NOT_CONFIGURED_MESSAGE, code: "ai_not_configured" });
    expect(log.mock.calls).toEqual([[expect.stringContaining(`the platform's own key with HTTP ${statusCode}`)]]);
    log.mockRestore();
  });

  it("keeps the general error when the provider is down", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    mocks.generateObject.mockRejectedValue(Object.assign(new Error("Unavailable"), { statusCode: 503 }));

    const res = await post({ prompt: "todo app" });

    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "Failed to enhance prompt" });
    log.mockRestore();
  });

  it("rejects an empty prompt", async () => {
    const res = await post({ prompt: "   " });

    expect(res.status).toBe(400);
    expect(mocks.generateObject).not.toHaveBeenCalled();
  });

  it("says a prompt is too long in plain words", async () => {
    const res = await post({ prompt: "x".repeat(4_001) });

    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/too long to enhance.*4,000 characters/);
    expect(mocks.generateObject).not.toHaveBeenCalled();
  });

  it("returns 422 and never calls the model for credential-looking input", async () => {
    const res = await post({
      prompt: "todo app with key ghp_abcdefghijklmnopqrstuvwxyz123456",
    });

    expect(res.status).toBe(422);
    expect((await res.json()).code).toBe("credential_detected");
    expect(mocks.generateObject).not.toHaveBeenCalled();
  });

  it("returns the spec as editable text, using the cheap editor model", async () => {
    const res = await post({ prompt: "todo app" });

    expect(res.status).toBe(200);
    const { prompt } = await res.json();
    expect(prompt).toContain(SPEC.summary);
    expect(prompt).toContain("Pages:\n- Tasks: the list of todos");
    expect(prompt).toContain("Features:\n- Add, edit and delete tasks");
    expect(prompt).toContain(`Style:\n- Direction: ${SPEC.style.direction}\n- Light: ${SPEC.style.lightColors}`);
    expect(prompt).toContain(`- Signature: ${SPEC.style.signature}`);
    expect(prompt).toContain(`Data: ${SPEC.data}`);

    const { model, prompt: sent } = mocks.generateObject.mock.calls[0][0];
    expect(model.modelId).toBe("anthropic/claude-haiku-5.5");
    expect(model.provider).toBe("openai.chat");
    expect(sent).toContain("todo app");
  });

  it("keeps the user's own words, references and bans as written, and no made-up ones", async () => {
    mocks.generateObject.mockResolvedValue({
      object: { ...SPEC, style: { ...SPEC.style, userWords: ["NO purple gradients", "like an old  train timetable", "sleek and modern", " "] } },
    });

    const { prompt } = await (await post({ prompt: "todo app, no purple gradients, like an old train timetable. Costs $& less" })).json();

    expect(prompt).toContain('- In your words: "NO purple gradients"; "like an old  train timetable"\n- Direction:');
    expect(prompt).not.toContain("sleek and modern");
    const { prompt: sent } = mocks.generateObject.mock.calls[0][0];
    expect(sent).toContain("Costs $& less");
    expect(sent).toContain(STYLE_GUIDE);
    expect(sent).toContain("The colours you write yourself are never purple, violet, indigo or a gradient, unless the idea asks for it.");
    expect(sent).toContain('Keep file mentions such as @src/App.tsx or @"my notes.txt" exactly as written.');
  });

  it("returns 500 JSON when generation fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    mocks.generateObject.mockRejectedValue(new Error("boom"));

    const res = await post({ prompt: "todo app" });

    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "Failed to enhance prompt" });
  });

  it("gives up on a model that never answers", async () => {
    fakeTimeoutSignal();
    mocks.generateObject.mockImplementation(neverAnswers);
    vi.spyOn(console, "error").mockImplementation(() => {});
    let status: number | undefined;
    void post({ prompt: "todo app" }).then((res) => (status = res.status));

    await vi.advanceTimersByTimeAsync(30_000 - 1);
    expect(mocks.generateObject).toHaveBeenCalled();
    expect(status).toBeUndefined();

    await vi.advanceTimersByTimeAsync(1);
    expect(status).toBe(500);
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("rate limits per user", async () => {
    for (let i = 0; i < ENHANCE_PROMPT_RATE_LIMIT.limit; i++) {
      expect((await post({ prompt: "todo app" })).status).toBe(200);
    }

    const res = await post({ prompt: "todo app" });

    expect(res.status).toBe(429);
    expect(res.headers.get("Retry-After")).toBeTruthy();
  });
});
