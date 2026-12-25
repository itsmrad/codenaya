import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  generateObject: vi.fn(),
  query: vi.fn(),
  mutation: vi.fn(),
  openProviderKey: vi.fn(),
  getFirecrawl: vi.fn(),
}));

vi.mock("@clerk/nextjs/server", () => ({ auth: mocks.auth }));
vi.mock("ai", () => ({ generateObject: mocks.generateObject }));
vi.mock("@/lib/convex-client", async () => {
  const { withEnvPlatform } = await import("@/features/ai-providers/server/active-platform.mock");
  return { convex: { query: withEnvPlatform(mocks.query), mutation: mocks.mutation } };
});
vi.mock("@/features/ai-providers/server/sealed-key", () => ({
  openProviderKey: mocks.openProviderKey,
}));
vi.mock("@/lib/firecrawl", () => ({ getFirecrawl: mocks.getFirecrawl }));

import { fakeTimeoutSignal, neverAnswers } from "./model-timeout.mock";
import { QUICK_EDIT_TIMEOUT_MS } from "@/lib/request-timeouts";
import { AI_NOT_CONFIGURED_MESSAGE } from "@/features/ai-providers/server/platform-model";
import { POST as suggestionPOST } from "./suggestion/route";
import { POST as quickEditPOST } from "./quick-edit/route";
import { MAX_SCRAPED_CHARS, MAX_SCRAPE_URLS } from "@/lib/scrape-limits";

const post = (body: unknown) =>
  new Request("http://localhost/api/editor", {
    method: "POST",
    body: JSON.stringify(body),
  });

const openAiKey = {
  _id: "key_1",
  userId: "user_1",
  provider: "openai" as const,
  label: "Work key",
  status: "active" as const,
};

const routes = [
  {
    name: "suggestion",
    call: () =>
      suggestionPOST(
        post({
          fileName: "index.ts",
          code: "const a = ",
          currentLine: "const a = ",
          textBeforeCursor: "const a = ",
          textAfterCursor: "",
          lineNumber: 1,
        }),
      ),
    result: { suggestion: "1;" },
    timeoutMs: 10_000,
  },
  {
    name: "quick-edit",
    call: () =>
      quickEditPOST(post({ fileName: "index.ts", selectedCode: "let a = 1", instruction: "use const" })),
    result: { editedCode: "const a = 1" },
    timeoutMs: QUICK_EDIT_TIMEOUT_MS - 2_000,
  },
];

describe.each(routes)("POST /api/$name", ({ call, result, timeoutMs }) => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.unstubAllEnvs();
    vi.stubEnv("OPENROUTER_API_KEY", "sk-or-test");
    vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", "ik");
    mocks.auth.mockResolvedValue({ userId: "user_1" });
    mocks.generateObject.mockResolvedValue({ object: result });
    // No default key: the platform model.
    mocks.query.mockResolvedValue(null);
    mocks.openProviderKey.mockResolvedValue("sk-user-secret");
  });

  it("gives up on a model that never answers", async () => {
    fakeTimeoutSignal();
    mocks.generateObject.mockImplementation(neverAnswers);
    vi.spyOn(console, "error").mockImplementation(() => {});
    let status: number | undefined;
    void call().then((res) => (status = res.status));

    await vi.advanceTimersByTimeAsync(timeoutMs - 1);
    expect(mocks.generateObject).toHaveBeenCalled();
    expect(status).toBeUndefined();

    await vi.advanceTimersByTimeAsync(1);
    expect(status).toBe(500);
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("returns 401 when signed out", async () => {
    mocks.auth.mockResolvedValue({ userId: null });

    const res = await call();

    expect(res.status).toBe(401);
    expect(mocks.generateObject).not.toHaveBeenCalled();
  });

  it("returns a 503 JSON error when OpenRouter is not configured", async () => {
    vi.stubEnv("OPENROUTER_API_KEY", "");

    const res = await call();

    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({
      error: AI_NOT_CONFIGURED_MESSAGE,
      code: "ai_not_configured",
    });
    expect(mocks.generateObject).not.toHaveBeenCalled();
  });

  it("generates with the OpenRouter editor model", async () => {
    const res = await call();

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(result);
    const { model } = mocks.generateObject.mock.calls[0][0];
    expect(model.modelId).toBe("anthropic/claude-haiku-5.5");
    expect(model.provider).toBe("openai.chat");
  });

  it("generates on the user's default key when one is set", async () => {
    mocks.query.mockResolvedValue({ key: openAiKey, modelId: "gpt-5.6-sol" });

    const res = await call();

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(result);
    const { model } = mocks.generateObject.mock.calls[0][0];
    expect(model.modelId).toBe("gpt-6-luna");
    expect(model.provider).toBe("openai.responses");
  });

  it("returns a typed 422 when the provider refuses the default key", async () => {
    mocks.query.mockResolvedValue({ key: openAiKey, modelId: "gpt-5.6-sol" });
    mocks.generateObject.mockRejectedValue(new Error("Incorrect API key provided"));

    const res = await call();

    expect(res.status).toBe(422);
    expect(await res.json()).toEqual({
      error: expect.stringContaining("Work key key was rejected"),
      code: "provider_key",
    });
  });
});

describe("the user's code in the prompt", () => {
  // The patterns `String.replace` reads in a replacement, and the prompts' own placeholders.
  const code = "const price = `$${amount}`; // $& $' {instruction} {nextLines}";

  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("OPENROUTER_API_KEY", "sk-or-test");
    vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", "ik");
    mocks.auth.mockResolvedValue({ userId: "user_1" });
    mocks.query.mockResolvedValue(null);
  });

  it("reaches the model as written in a quick edit", async () => {
    mocks.generateObject.mockResolvedValue({ object: { editedCode: "" } });
    await quickEditPOST(post({ fileName: "a.ts", selectedCode: code, fullCode: code, instruction: "add $$" }));
    const { prompt } = mocks.generateObject.mock.calls[0][0];
    expect(prompt).toContain(`<selected_code>\n${code}\n</selected_code>`);
    expect(prompt).toContain(`<full_code_context>\n${code}\n</full_code_context>`);
    expect(prompt).toContain("<instruction>\nadd $$\n</instruction>");
  });

  it("reaches the model as written in a suggestion", async () => {
    mocks.generateObject.mockResolvedValue({ object: { suggestion: "" } });
    await suggestionPOST(post({
      fileName: "a.ts", code, currentLine: code, textBeforeCursor: code, textAfterCursor: "", lineNumber: 1,
    }));
    const { prompt } = mocks.generateObject.mock.calls[0][0];
    expect(prompt).toContain(`<current_line number="1">${code}</current_line>`);
    expect(prompt).toContain(`<full_code>\n${code}\n</full_code>`);
  });
});

describe("editor AI input caps (#242)", () => {
  const huge = "x".repeat(200_001);

  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("OPENROUTER_API_KEY", "sk-or-test");
    vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", "ik");
    mocks.auth.mockResolvedValue({ userId: "user_1" });
    mocks.query.mockResolvedValue(null);
    mocks.generateObject.mockResolvedValue({ object: { editedCode: "const a = 1" } });
  });

  it.each([
    [
      "suggestion",
      () =>
        suggestionPOST(
          post({
            fileName: "index.ts",
            code: huge,
            currentLine: "",
            textBeforeCursor: "",
            textAfterCursor: "",
            lineNumber: 1,
          }),
        ),
    ],
    ["quick-edit", () => quickEditPOST(post({ fileName: "index.ts", selectedCode: huge, instruction: "use const" }))],
  ])("%s answers 400 for code over 200k characters", async (_name, call) => {
    const res = await call();

    expect(res.status).toBe(400);
    expect(mocks.generateObject).not.toHaveBeenCalled();
  });

  it.each([
    [".env", ".env"],
    ["a nested .ENV.local", "sub/.ENV.local"],
    ["a trailing space", ".env.production "],
    ["a 100k-character name", `a${". ".repeat(50_000)}`],
  ])("suggestion never sends %s to the model", async (_label, fileName) => {
    const res = await suggestionPOST(
      post({
        fileName,
        code: "API_KEY=CANARY_VALUE_123",
        currentLine: "API_KEY=",
        textBeforeCursor: "API_KEY=",
        textAfterCursor: "",
        lineNumber: 1,
      }),
    );

    expect(await res.json()).toEqual({ suggestion: "" });
    expect(mocks.generateObject).not.toHaveBeenCalled();
  });

  it.each([
    [".env", ".env"],
    ["a nested .ENV.local", "sub/.ENV.local"],
    ["a trailing space", ".env.production "],
  ])("quick-edit refuses %s without calling the model", async (_label, fileName) => {
    const res = await quickEditPOST(
      post({ fileName, selectedCode: "MODE=dev", fullCode: "MODE=dev", instruction: "use prod" }),
    );

    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: expect.any(String), code: "secret_file" });
    expect(mocks.generateObject).not.toHaveBeenCalled();
    expect(mocks.query).not.toHaveBeenCalled();
  });

  it.each([
    ["missing", undefined],
    ["empty", ""],
    ["blank", "  "],
    ["100k-character", `a${". ".repeat(50_000)}`],
  ])("quick-edit answers 400 for a %s file name", async (_label, fileName) => {
    const res = await quickEditPOST(
      post({ fileName, selectedCode: "let a = 1", instruction: "use const" }),
    );

    expect(res.status).toBe(400);
    expect(mocks.generateObject).not.toHaveBeenCalled();
  });

  it("quick-edit scrapes at most MAX_SCRAPE_URLS URLs and truncates each page", async () => {
    const scrape = vi.fn(async () => ({ markdown: "~".repeat(MAX_SCRAPED_CHARS) + "TAIL" }));
    mocks.getFirecrawl.mockReturnValue({ scrape });
    const urls = Array.from({ length: MAX_SCRAPE_URLS + 1 }, (_, i) => `https://example.com/${i}`);

    const res = await quickEditPOST(
      post({ fileName: "index.ts", selectedCode: "let a = 1", instruction: `follow ${urls.join(" ")}` }),
    );

    expect(res.status).toBe(200);
    expect(scrape).toHaveBeenCalledTimes(MAX_SCRAPE_URLS);
    expect(scrape).toHaveBeenCalledWith("https://example.com/0", { formats: ["markdown"], timeout: 10_000 });
    const [{ prompt }] = mocks.generateObject.mock.calls[0];
    // Counted, not matched: `toContain` on long runs of one char is very slow.
    expect(prompt.split("~").length - 1).toBe(MAX_SCRAPE_URLS * MAX_SCRAPED_CHARS);
    expect(prompt).not.toContain("TAIL");
  });
});
