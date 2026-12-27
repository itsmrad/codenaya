import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { HTTPError } from "ky";

import { SERVER_ROUTE_TIMEOUT_MS } from "@/lib/request-timeouts";

import { peekPendingPrompt, savePendingPrompt } from "../utils/pending-prompt";
import { resetProjectHandoff } from "../utils/project-handoff";
import { createWithPromptBody, useCreateProjectFromPrompt } from "./use-create-project-from-prompt";

const model = { modelId: "x-ai/grok-4.7" };

describe("createWithPromptBody", () => {
  it.each(["vite", "next"] as const)("sends the picked %s framework to creation", async (framework) => {
    const { createProject } = useCreateProjectFromPrompt();
    mocks.ask.mockResolvedValue(null);
    mocks.post.mockReturnValue({ json: async () => ({ projectId: "project-1" }) });
    await createProject("A blog", undefined, false, "build", framework);
    expect(mocks.post).toHaveBeenLastCalledWith("/api/projects/create-with-prompt", {
      json: expect.objectContaining({ framework }),
      timeout: SERVER_ROUTE_TIMEOUT_MS,
    });
  });

  it("keeps legacy callers eligible for prompt-based framework detection", () => {
    expect(createWithPromptBody("A Next.js blog", model)).not.toHaveProperty("framework");
  });

  it("sends the picked mode", () => {
    expect(createWithPromptBody("A kanban board", model, undefined, false, "swarm")).toMatchObject({
      prompt: "A kanban board",
      model,
      mode: "swarm",
    });
    expect(createWithPromptBody("A blog", model, undefined, true, "plan")).toMatchObject({ mode: "plan", fromLanding: true });
  });

  it("sends the look of an older draft, and no field without one", () => {
    expect(createWithPromptBody("A blog", model, undefined, false, "build", undefined, "arcade")).toMatchObject({ designKit: "arcade" });
    expect(createWithPromptBody("A blog", model)).not.toHaveProperty("designKit");
  });

  it("omits the mode for build, as the chat composer does", () => {
    expect(createWithPromptBody("A blog", model, undefined, false, "build")).not.toHaveProperty("mode");
    expect(createWithPromptBody("A blog", model)).not.toHaveProperty("mode");
  });
});

// Hook callbacks can be exercised in Node without mounting the dashboard.
vi.mock("react", async (importOriginal) => ({
  ...await importOriginal<typeof import("react")>(),
  useCallback: (callback: unknown) => callback,
  useRef: (current: unknown) => ({ current }),
  useState: (value: unknown) => [value, vi.fn()],
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: mocks.push }) }));
vi.mock("@/features/conversations/hooks/use-agent-model", () => ({ useAgentModel: () => [model] }));
vi.mock("./use-start-pictures", () => ({ useUploadStartPictures: () => mocks.upload }));
vi.mock("./use-projects", () => ({ useUpdateProjectInstructions: () => vi.fn() }));
vi.mock("@/features/conversations/components/setup-questions-dialog", () => ({ askSetupQuestions: (ask: unknown) => mocks.ask(ask), forgetSetup: () => mocks.forget() }));
vi.mock("@/features/conversations/setup-questions", () => ({
  setupQuestionFor: () => ({ id: "q" }),
  withSetupAnswers: (text: string) => text,
  withSetupDecisions: () => undefined,
}));
vi.mock("sonner", () => ({ toast: mocks.toast }));
vi.mock("ky", async (importOriginal) => ({
  ...await importOriginal<typeof import("ky")>(),
  default: { post: (...args: unknown[]) => mocks.post(...args) },
}));

const mocks = vi.hoisted(() => ({
  ask: vi.fn(), forget: vi.fn(), post: vi.fn(), push: vi.fn(), sent: vi.fn(),
  upload: vi.fn(async (): Promise<{ images: string[]; sent: () => void }> => ({ images: [], sent: () => {} })),
  toast: { success: vi.fn(), error: vi.fn(), dismiss: vi.fn() },
}));

describe("createProject failure contract and submission lock", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.ask.mockResolvedValue(null);
    mocks.post.mockReturnValue({ json: async () => ({ projectId: "project-1" }) });
  });

  it("a success that finishes after a user change neither navigates nor toasts", async () => {
    let finish!: (value: { projectId: string }) => void;
    mocks.post.mockReturnValue({ json: () => new Promise((resolve) => { finish = resolve; }) });
    const { createProject } = useCreateProjectFromPrompt();
    const created = createProject("A blog");
    await vi.waitFor(() => expect(mocks.post).toHaveBeenCalledTimes(1));
    resetProjectHandoff();
    finish({ projectId: "project-1" });
    expect(await created).toBe(false);
    expect(mocks.push).not.toHaveBeenCalled();
    expect(mocks.toast.success).not.toHaveBeenCalled();
  });

  it("blocks concurrent calls before setup answers and during creation", async () => {
    let answer!: (value: null) => void;
    let finish!: (value: { projectId: string }) => void;
    mocks.ask.mockImplementation(() => new Promise((resolve) => { answer = resolve; }));
    mocks.post.mockReturnValue({ json: () => new Promise((resolve) => { finish = resolve; }) });
    const { createProject } = useCreateProjectFromPrompt();
    const first = createProject("A blog");
    expect(await createProject("A blog")).toBe(false);
    expect(mocks.ask).toHaveBeenCalledTimes(1);
    answer(null);
    await vi.waitFor(() => expect(mocks.post).toHaveBeenCalled());
    expect(await createProject("A blog")).toBe(false);
    expect(mocks.post).toHaveBeenCalledTimes(1);
    finish({ projectId: "project-1" });
    expect(await first).toBe(true);
    expect(mocks.push).toHaveBeenCalledTimes(1);
  });

  it("returns false on request failure and permits a successful retry", async () => {
    mocks.post.mockReturnValueOnce({ json: async () => { throw new Error("offline"); } });
    const { createProject } = useCreateProjectFromPrompt();
    expect(await createProject("A blog")).toBe(false);
    expect(mocks.push).not.toHaveBeenCalled();
    expect(await createProject("A blog")).toBe(true);
    expect(mocks.post).toHaveBeenCalledTimes(2);
  });

  it("builds from the edited plan, and forgets it only once the project is there", async () => {
    mocks.ask.mockResolvedValue({ answers: {}, message: "A blog\n\nBuild this plan:" });
    mocks.post.mockReturnValueOnce({ json: async () => { throw new Error("offline"); } });
    const { createProject } = useCreateProjectFromPrompt();
    expect(await createProject("A blog", undefined, false, "plan")).toBe(false);
    expect(mocks.forget).not.toHaveBeenCalled();
    expect(await createProject("A blog", undefined, false, "plan")).toBe(true);
    expect(mocks.forget).toHaveBeenCalledTimes(1);
    const { json } = mocks.post.mock.calls[1][1];
    expect(json).toMatchObject({ prompt: "A blog\n\nBuild this plan:" });
    expect(json).not.toHaveProperty("mode");
  });

  it("sends no look from any start, only the one an older saved prompt still has", async () => {
    const { createProject } = useCreateProjectFromPrompt();
    const plan = { answers: {}, message: "A blog\n\nBuild this plan:" };
    const body = async (outcome: unknown, ...args: Parameters<typeof createProject>) => {
      mocks.ask.mockResolvedValue(outcome);
      expect(await createProject(...args)).toBe(true);
      return mocks.post.mock.lastCall![1].json;
    };
    for (const json of [
      await body(null, "A blog", undefined, true),
      await body({ answers: { purpose: "my bakery" } }, "A blog", undefined, false, "build"),
      await body(plan, "A blog", undefined, false, "plan", undefined, undefined, true),
    ]) {
      expect(json).not.toHaveProperty("designKit");
      expect(json).not.toHaveProperty("styleWorld");
    }
    expect(await body(null, "A blog", undefined, true, undefined, undefined, "arcade")).toMatchObject({ designKit: "arcade" });
    expect(await body(plan, "A blog", undefined, true, "plan", undefined, "arcade", true)).toMatchObject({ designKit: "arcade" });
  });

  it("opens on the plan without a question when asked to plan first; Skip then builds the prompt as typed", async () => {
    const { createProject } = useCreateProjectFromPrompt();
    expect(await createProject("A blog", undefined, false, "plan", undefined, undefined, true)).toBe(true);
    expect(mocks.ask).toHaveBeenCalledWith(expect.objectContaining({ prompt: "A blog", plan: true, question: undefined }));
    const { json } = mocks.post.mock.calls[0][1];
    expect(json.prompt).toBe("A blog");
    expect(json).not.toHaveProperty("mode");
  });

  it("opens a finished template on its preview, and anything else as before", async () => {
    const { createProject } = useCreateProjectFromPrompt();
    expect(await createProject("A blog", "blog")).toBe(true);
    expect(mocks.push).toHaveBeenLastCalledWith("/projects/project-1?view=preview");
    expect(await createProject("A blog")).toBe(true);
    expect(mocks.push).toHaveBeenLastCalledWith("/projects/project-1");
  });

  it("returns false on setup cancellation and permits retry", async () => {
    mocks.ask.mockResolvedValueOnce(undefined);
    const { createProject } = useCreateProjectFromPrompt();
    expect(await createProject("A blog")).toBe(false);
    expect(mocks.post).not.toHaveBeenCalled();
    expect(await createProject("A blog")).toBe(true);
  });

  it("shows why a model off the plan was refused, and lets the user try again", async () => {
    const message = "This model isn't available on your plan.";
    const error = new HTTPError(
      new Response(JSON.stringify({ code: "plan_model_unavailable", error: message }), { status: 403 }),
      new Request("https://example.test"),
      {} as never,
    );
    mocks.post.mockReturnValueOnce({ json: async () => { throw error; } });
    const { createProject } = useCreateProjectFromPrompt();
    expect(await createProject("A blog")).toBe(false);
    expect(mocks.toast.error).toHaveBeenCalledWith(message);
    expect(mocks.push).not.toHaveBeenCalled();
  });

  const answer = (status: number, body: object, headers?: HeadersInit) => new HTTPError(
    new Response(JSON.stringify(body), { status, headers }),
    new Request("https://example.test"),
    {} as never,
  );
  it.each([
    ["too many in a minute", answer(429, { error: "Too many requests. Try again in 42 second(s)." }, { "Retry-After": "42" }), /in 42 seconds/],
    ["a prompt over the limit", answer(400, { error: "Invalid request", details: { prompt: ["Too big"] } }), /too long.*50,000/],
    ["a session that ended", answer(401, { error: "Unauthorized" }), /signed out/],
    // The server may have made it: doing it again makes a second project.
    ["no answer", new TypeError("Failed to fetch"), /may already be there/],
    ["a gateway that gave up", answer(504, {}), /may already be there/],
    ["a server error", answer(500, {}), /^Unable to create project$/],
  ])("says what to do after %s", async (_, error, words) => {
    mocks.post.mockReturnValueOnce({ json: async () => { throw error; } });
    const { createProject } = useCreateProjectFromPrompt();
    expect(await createProject("A blog")).toBe(false);
    expect(mocks.toast.error).toHaveBeenCalledExactlyOnceWith(expect.stringMatching(words));
  });

  it("counts dispatch failure with an existing project as success", async () => {
    const error = new HTTPError(
      new Response(JSON.stringify({ code: "dispatch_failed", projectId: "project-1" }), { status: 502 }),
      new Request("https://example.test"),
      {} as never,
    );
    mocks.post.mockReturnValueOnce({ json: async () => { throw error; } });
    const { createProject } = useCreateProjectFromPrompt();
    expect(await createProject("A blog")).toBe(true);
    expect(mocks.push).toHaveBeenCalledWith("/projects/project-1");
  });

  describe("the pictures in the box", () => {
    beforeEach(() => {
      mocks.upload.mockResolvedValue({ images: ["s1"], sent: mocks.sent });
    });
    afterEach(() => {
      mocks.upload.mockResolvedValue({ images: [], sent: () => {} });
    });

    it("go with the prompt, and leave the box once the project exists", async () => {
      expect(await useCreateProjectFromPrompt().createProject("Build this")).toBe(true);
      expect(mocks.post.mock.calls[0][1].json).toMatchObject({ prompt: "Build this", images: ["s1"] });
      expect(mocks.sent).toHaveBeenCalledTimes(1);
    });

    it("stay in the box when nothing was created", async () => {
      mocks.post.mockReturnValueOnce({ json: async () => { throw new Error("offline"); } });
      expect(await useCreateProjectFromPrompt().createProject("Build this")).toBe(false);
      expect(mocks.sent).not.toHaveBeenCalled();
    });

    it("stop the start when they can't be uploaded, instead of going missing", async () => {
      mocks.upload.mockRejectedValueOnce(new Error("offline"));
      expect(await useCreateProjectFromPrompt().createProject("Build this")).toBe(false);
      expect(mocks.post).not.toHaveBeenCalled();
      expect(mocks.toast.error).toHaveBeenCalledWith(expect.stringContaining("couldn't be sent"));
    });

    it("wait for the plan: they stay in the box when it is closed or the start fails, and go with its build", async () => {
      const { createProject } = useCreateProjectFromPrompt();
      const planFirst = () => createProject("Build this", undefined, false, "plan", undefined, undefined, true);
      mocks.ask.mockResolvedValueOnce(undefined);
      expect(await planFirst()).toBe(false);
      expect(mocks.upload).not.toHaveBeenCalled();

      mocks.ask.mockResolvedValue({ answers: {}, message: "Build this\n\nBuild this plan:" });
      mocks.post.mockReturnValueOnce({ json: async () => { throw new Error("offline"); } });
      expect(await planFirst()).toBe(false);
      expect(mocks.sent).not.toHaveBeenCalled();
      expect(mocks.forget).not.toHaveBeenCalled();

      expect(await planFirst()).toBe(true);
      expect(mocks.post.mock.lastCall?.[1].json).toMatchObject({ prompt: "Build this\n\nBuild this plan:", images: ["s1"] });
      expect(mocks.sent).toHaveBeenCalledTimes(1);
    });

    it("stay in the box when a template starts", async () => {
      expect(await useCreateProjectFromPrompt().createProject("A shop", "todo" as never)).toBe(true);
      expect(mocks.upload).not.toHaveBeenCalled();
      expect(mocks.sent).not.toHaveBeenCalled();
    });
  });

  describe("credential refusals and the saved landing draft", () => {
    const secret = "Use this key sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789";
    const refusal = () => new HTTPError(
      new Response(JSON.stringify({ code: "credential_detected", error: "No credentials" }), { status: 400 }),
      new Request("https://example.test"),
      {} as never,
    );

    beforeEach(() => {
      const store = new Map<string, string>();
      vi.stubGlobal("localStorage", {
        getItem: (key: string) => store.get(key) ?? null,
        setItem: (key: string, value: string) => void store.set(key, value),
        removeItem: (key: string) => void store.delete(key),
      });
      savePendingPrompt(secret);
    });
    afterEach(() => vi.unstubAllGlobals());

    it("drops the draft on a client-side refusal only from the landing page", async () => {
      const { createProject } = useCreateProjectFromPrompt();
      expect(await createProject(secret)).toBe(false);
      expect(peekPendingPrompt()).not.toBeNull();
      expect(await createProject(secret, undefined, true)).toBe(false);
      expect(peekPendingPrompt()).toBeNull();
      expect(mocks.post).not.toHaveBeenCalled();
    });

    it("drops the draft on a server-side refusal only from the landing page", async () => {
      mocks.post.mockReturnValue({ json: async () => { throw refusal(); } });
      const { createProject } = useCreateProjectFromPrompt();
      expect(await createProject("A blog")).toBe(false);
      expect(peekPendingPrompt()).not.toBeNull();
      expect(await createProject("A blog", undefined, true)).toBe(false);
      expect(peekPendingPrompt()).toBeNull();
    });

    it("a stale credential refusal leaves the next user's draft alone", async () => {
      let fail!: (reason: unknown) => void;
      mocks.post.mockReturnValue({ json: () => new Promise((_, reject) => { fail = reject; }) });
      const { createProject } = useCreateProjectFromPrompt();
      const created = createProject("A blog", undefined, true);
      await vi.waitFor(() => expect(mocks.post).toHaveBeenCalledTimes(1));
      resetProjectHandoff();
      savePendingPrompt("B's draft");
      fail(refusal());
      expect(await created).toBe(false);
      expect(peekPendingPrompt()).toBe("B's draft");
      expect(mocks.toast.error).not.toHaveBeenCalled();
    });

    it("keeps the draft for other failures", async () => {
      mocks.post.mockReturnValue({ json: async () => { throw new Error("offline"); } });
      const { createProject } = useCreateProjectFromPrompt();
      expect(await createProject("A blog", undefined, true)).toBe(false);
      expect(peekPendingPrompt()).not.toBeNull();
    });
  });
});
