import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useCreateProjectFromPrompt } from "./use-create-project-from-prompt";

// Real ky over a slow fetch: the sibling test file mocks ky, so this lives apart.
vi.mock("react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react")>()),
  useCallback: (callback: unknown) => callback,
  useRef: (current: unknown) => ({ current }),
  useState: (value: unknown) => [value, vi.fn()],
}));
const push = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));
vi.mock("@/features/conversations/hooks/use-agent-model", () => ({
  useAgentModel: () => [{ modelId: "x-ai/grok-4.7" }],
}));
vi.mock("./use-start-pictures", () => ({ hasStartPictures: async () => false, useUploadStartPictures: () => async () => ({ images: [], sent: vi.fn() }) }));
vi.mock("./use-projects", () => ({ useUpdateProjectInstructions: () => vi.fn() }));
vi.mock("@/features/conversations/components/setup-questions-dialog", () => ({ askSetupQuestions: vi.fn(), forgetSetup: vi.fn() }));
vi.mock("@/features/conversations/setup-questions", () => ({
  setupQuestionsFor: () => [],
  withSetupAnswers: (text: string) => text,
  withSetupDecisions: () => undefined,
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

/** A route that answers after `ms`, unless the caller gives up first. */
const slowFetch = (ms: number) =>
  vi.fn(
    (request: Request) =>
      new Promise<Response>((resolve, reject) => {
        request.signal.addEventListener("abort", () => reject(request.signal.reason));
        setTimeout(() => resolve(Response.json({ projectId: "project-1" })), ms);
      }),
  );

describe("createProject on a slow server", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    // Node has no page origin to resolve the app's relative URLs against.
    const NativeRequest = Request;
    vi.stubGlobal(
      "Request",
      class extends NativeRequest {
        constructor(input: RequestInfo | URL, init?: RequestInit) {
          super(typeof input === "string" ? new URL(input, "http://localhost") : input, init);
        }
      },
    );
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("waits past 10 s and sends the request once", async () => {
    const fetch = slowFetch(60_000);
    vi.stubGlobal("fetch", fetch);
    const { createProject } = useCreateProjectFromPrompt();

    const created = createProject("A blog");
    await vi.advanceTimersByTimeAsync(60_000);

    expect(await created).toBe(true);
    expect(push).toHaveBeenCalledWith("/projects/project-1");
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});
