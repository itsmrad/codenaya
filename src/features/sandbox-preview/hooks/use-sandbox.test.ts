import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Doc, Id } from "../../../../convex/_generated/dataModel";

// Node has no DOM renderer. Keep hook state and effect lifetimes across renders;
// fetch, timers and the complete useSandbox implementation run normally.
const hooks = vi.hoisted(() => {
  type Slot = { value?: unknown; deps?: unknown[]; cleanup?: () => void };
  const slots: Slot[] = [];
  let cursor = 0;
  const effects: (() => void)[] = [];
  const next = () => slots[cursor++] ?? (slots[cursor - 1] = {});
  const changed = (slot: Slot, deps: unknown[]) =>
    !slot.deps || deps.some((dep, i) => !Object.is(dep, slot.deps?.[i]));
  return {
    reset: () => { slots.length = 0; effects.length = 0; cursor = 0; },
    render: () => { cursor = 0; },
    commit: () => { effects.splice(0).forEach((effect) => effect()); },
    unmount: () => { slots.forEach((slot) => slot.cleanup?.()); },
    useState: (initial: unknown) => {
      const slot = next();
      if (!("value" in slot)) slot.value = typeof initial === "function" ? initial() : initial;
      return [slot.value, (update: unknown) => {
        slot.value = typeof update === "function" ? update(slot.value) : update;
      }];
    },
    useRef: (initial: unknown) => {
      const slot = next();
      return slot.value ?? (slot.value = { current: initial });
    },
    useCallback: (callback: unknown, deps: unknown[]) => {
      const slot = next();
      if (changed(slot, deps)) { slot.value = callback; slot.deps = deps; }
      return slot.value;
    },
    useEffect: (effect: () => (() => void) | undefined, deps: unknown[]) => {
      const slot = next();
      if (!changed(slot, deps)) return;
      slot.deps = deps;
      effects.push(() => { slot.cleanup?.(); slot.cleanup = effect(); });
    },
  };
});
vi.mock("react", () => hooks);
import { useSandbox as runSandboxHook } from "./use-sandbox";

const file = (content: string): Doc<"files"> => ({
  _id: "app" as Id<"files">, _creationTime: 1, projectId: "project" as Id<"projects">,
  name: "App.tsx", type: "file", content, updatedAt: 1,
});
const deferred = <T>() => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
};
const patch = vi.fn<typeof fetch>();
/** The answers to "does it still run?". */
const check = vi.fn<typeof fetch>();
/** What the server's `ready` says besides the id and url. */
let readyExtra: { endsInMs?: number };
/** What the dev server printed before it. */
let output: string;
const page = Object.assign(new EventTarget(), { visibilityState: "visible" });
let files: Doc<"files">[];
let enabled: boolean;
const render = () => {
  hooks.render();
  const result = runSandboxHook({ files, enabled });
  hooks.commit();
  return result;
};
const edit = (content: string) => { files = [file(content)]; return render(); };
const payloads = () => patch.mock.calls.map(([, init]) => JSON.parse(String(init?.body)).files);

beforeEach(async () => {
  vi.useFakeTimers();
  hooks.reset();
  patch.mockReset();
  patch.mockImplementation(async () => Response.json({ success: true }));
  check.mockReset();
  check.mockImplementation(async () => Response.json({ status: "running", endsInMs: 600_000 }));
  readyExtra = {};
  output = "";
  page.visibilityState = "visible";
  vi.stubGlobal("document", page);
  vi.stubGlobal("window", { addEventListener: vi.fn(), removeEventListener: vi.fn() });
  vi.stubGlobal("fetch", vi.fn(async (url, init) => {
    if (init?.method === "PATCH") return patch(url, init);
    if (init?.method === "DELETE") return Response.json({ success: true });
    if (init?.method !== "POST") return check(url, init);
    return new Response(`${JSON.stringify({ type: "output", data: output })}\n${JSON.stringify({ type: "ready", sandboxId: "sbx_1", previewUrl: "https://preview.test", ...readyExtra })}\n`);
  }));
  enabled = true;
  files = [file("boot")];
  render();
  await vi.advanceTimersByTimeAsync(0);
  expect(render().status).toBe("running");
  await vi.advanceTimersByTimeAsync(300);
});
afterEach(() => {
  hooks.unmount();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("boots and syncs files without manual command settings", async () => {
  const boot = vi.mocked(fetch).mock.calls.find(([, init]) => init?.method === "POST");
  expect(JSON.parse(String(boot?.[1]?.body))).toEqual({
    files: [{ path: "App.tsx", content: "boot" }],
  });
  edit("updated");
  await vi.advanceTimersByTimeAsync(300);
  expect(JSON.parse(String(patch.mock.calls[0][1]?.body))).toEqual({
    files: [{ path: "App.tsx", content: "updated" }],
  });
});

it("sends what the agent wrote while the sandbox was starting, once it runs (#338)", async () => {
  const boot = deferred<Response>();
  // By method: the restart also sends a DELETE for the old sandbox.
  vi.mocked(fetch).mockImplementation(async (url, init) => {
    if (init?.method === "POST") return boot.promise;
    return init?.method === "PATCH" ? patch(url, init) : Response.json({ success: true });
  });
  render().restart();
  files = [file("starter")];
  render();
  await vi.advanceTimersByTimeAsync(0);
  edit("first page");
  await vi.advanceTimersByTimeAsync(5_000);
  edit("second page");
  await vi.advanceTimersByTimeAsync(5_000);
  expect(patch).not.toHaveBeenCalled();

  boot.resolve(new Response(`${JSON.stringify({ type: "ready", sandboxId: "sbx_2", previewUrl: "https://preview.test" })}\n`));
  await vi.advanceTimersByTimeAsync(0);
  expect(render().status).toBe("running");
  await vi.advanceTimersByTimeAsync(1_000);

  const posts = vi.mocked(fetch).mock.calls.filter(([, init]) => init?.method === "POST");
  expect(JSON.parse(String(posts.at(-1)?.[1]?.body)).files).toEqual([{ path: "App.tsx", content: "starter" }]);
  expect(patch.mock.calls[0]![0]).toBe("/api/sandbox/sbx_2");
  expect(payloads()).toEqual([[{ path: "App.tsx", content: "second page" }]]);
});

describe("sandbox dev server recovery (#776)", () => {
  it("waits for the current package sync before restarting and serializes the next edit", async () => {
    const inflight = deferred<Response>();
    patch.mockReturnValueOnce(inflight.promise);
    edit("first");
    await vi.advanceTimersByTimeAsync(300);
    const fetchMock = vi.mocked(fetch);
    const recoveryResponse = deferred<Response>();
    fetchMock.mockImplementationOnce(() => recoveryResponse.promise);
    const recovery = render().recoverDevServer();
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchMock.mock.calls.filter(([, init]) => String(init?.body).includes("recover-esbuild"))).toHaveLength(0);
    edit("latest");
    await vi.advanceTimersByTimeAsync(300);
    inflight.resolve(Response.json({ success: true }));
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchMock).toHaveBeenLastCalledWith("/api/sandbox/sbx_1", expect.objectContaining({ method: "POST", body: '{"action":"recover-esbuild"}' }));
    expect(patch).toHaveBeenCalledTimes(1);
    recoveryResponse.resolve(Response.json({ status: "restarted" }));
    await expect(recovery).resolves.toBe("restarted");
    await vi.advanceTimersByTimeAsync(0);
    expect(payloads().at(-1)).toEqual([{ path: "App.tsx", content: "latest" }]);
  });

  it("syncs a still-debouncing edit before the recovery request", async () => {
    edit("pending");
    vi.mocked(fetch)
      .mockImplementationOnce((url, init) => patch(url, init))
      .mockResolvedValueOnce(Response.json({ status: "restarted" }));
    const recovery = render().recoverDevServer();
    await vi.advanceTimersByTimeAsync(0); // The 300 ms debounce has not elapsed.
    expect(payloads()).toEqual([[{ path: "App.tsx", content: "pending" }]]);
    const calls = vi.mocked(fetch).mock.calls.map(([, init]) => init?.method);
    expect(calls.lastIndexOf("PATCH")).toBeLessThan(calls.lastIndexOf("POST"));
    await expect(recovery).resolves.toBe("restarted");
    await vi.advanceTimersByTimeAsync(300);
    expect(patch).toHaveBeenCalledTimes(1); // The flushed timer does not sync twice.
  });

  it("uses the current abort signal after a sync wait and drops recovery after unmount", async () => {
    const inflight = deferred<Response>();
    patch.mockReturnValueOnce(inflight.promise);
    edit("first");
    await vi.advanceTimersByTimeAsync(300);
    const oldSignal = patch.mock.calls[0][1]?.signal;
    const recovery = render().recoverDevServer();
    render().restart();
    render();
    await vi.advanceTimersByTimeAsync(0);
    expect(oldSignal?.aborted).toBe(true);
    vi.mocked(fetch).mockResolvedValueOnce(Response.json({ status: "restarted" }));
    inflight.resolve(Response.json({ success: true }));
    await expect(recovery).resolves.toBe("restarted");
    const signal = vi.mocked(fetch).mock.calls.at(-1)?.[1]?.signal;
    expect(signal).not.toBe(oldSignal);
    expect(signal?.aborted).toBe(false);
    hooks.unmount();
    await expect(render().recoverDevServer()).resolves.toBe("unavailable");
  });

  it("does not block later edits after a failed restart", async () => {
    vi.mocked(fetch).mockRejectedValueOnce(new TypeError("offline"));
    await expect(render().recoverDevServer()).rejects.toThrow("offline");
    edit("after failure");
    await vi.advanceTimersByTimeAsync(300);
    expect(payloads()).toEqual([[{ path: "App.tsx", content: "after failure" }]]);
  });
});

describe("sandbox file sync acknowledgements", () => {
  const projectFiles = (framework: "vite" | "next", revision = 1) => [
    {
      ...file(JSON.stringify({ scripts: { dev: framework === "next" ? "next dev" : "vite" }, revision })),
      _id: "package" as Id<"files">, name: "package.json",
    },
    {
      ...file("export default {}"), _id: `${framework}-config` as Id<"files">,
      name: `${framework}.config.ts`,
    },
  ];
  const bootProject = async (framework: "vite" | "next") => {
    render().restart();
    files = projectFiles(framework);
    render();
    await vi.advanceTimersByTimeAsync(0);
    expect(render().status).toBe("running");
    await vi.advanceTimersByTimeAsync(300);
    patch.mockClear();
    vi.mocked(fetch).mockClear();
  };

  it.each(["vite", "next"] as const)("keeps the reinstall path for a %s dependency edit", async (framework) => {
    await bootProject(framework);
    files = projectFiles(framework, 2);
    render();
    await vi.advanceTimersByTimeAsync(300);
    expect(patch).toHaveBeenCalledTimes(1);
    expect(payloads()[0][0].path).toBe("package.json");
    expect(fetch).not.toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ method: "DELETE" }));
    expect(render().status).toBe("running");
  });

  it.each([
    ["vite", "next"],
    ["next", "vite"],
  ] as const)("fully reboots %s → %s before sending a reinstall", async (before, after) => {
    await bootProject(before);
    files = projectFiles(after);
    render();
    await vi.advanceTimersByTimeAsync(300);
    expect(patch).not.toHaveBeenCalled();
    expect(fetch).toHaveBeenCalledWith("/api/sandbox/sbx_1", expect.objectContaining({ method: "DELETE" }));
    render();
    await vi.advanceTimersByTimeAsync(0);
    expect(render().status).toBe("running");
    const boot = vi.mocked(fetch).mock.calls.find(([, init]) => init?.method === "POST");
    expect(JSON.parse(String(boot?.[1]?.body)).files).toEqual([
      { path: "package.json", content: files[0].content },
      { path: `${after}.config.ts`, content: files[1].content },
    ]);
    await vi.advanceTimersByTimeAsync(300);
    expect(patch).not.toHaveBeenCalled();
  });

  it("boots again when a static site gets a package.json", async () => {
    render().restart();
    const page = { ...file("<p>Hi"), name: "index.html" };
    files = [page];
    render();
    await vi.advanceTimersByTimeAsync(300);
    render();
    vi.mocked(fetch).mockClear();
    files = [page, { ...file("{}"), _id: "package" as Id<"files">, name: "package.json" }];
    render();
    await vi.advanceTimersByTimeAsync(300);
    expect(patch).not.toHaveBeenCalled();
    expect(fetch).toHaveBeenCalledWith("/api/sandbox/sbx_1", expect.objectContaining({ method: "DELETE" }));
  });

  it("detects a switch when the old config is removed after package.json was synced", async () => {
    await bootProject("next");
    const nextConfig = files[1];
    files = [...projectFiles("vite"), nextConfig];
    render();
    await vi.advanceTimersByTimeAsync(300);
    expect(patch).toHaveBeenCalledTimes(1);
    vi.mocked(fetch).mockClear();
    files = files.filter((file) => file.name !== "next.config.ts");
    render();
    await vi.advanceTimersByTimeAsync(300);
    expect(patch).toHaveBeenCalledTimes(1);
    expect(fetch).toHaveBeenCalledWith("/api/sandbox/sbx_1", expect.objectContaining({ method: "DELETE" }));
  });

  it("retains the boot framework across an incomplete package.json snapshot", async () => {
    await bootProject("next");
    files = [{ ...files[0], content: "{" }];
    render();
    await vi.advanceTimersByTimeAsync(300);
    expect(patch).toHaveBeenCalledTimes(1);
    expect(fetch).not.toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ method: "DELETE" }));
    files = projectFiles("vite");
    render();
    await vi.advanceTimersByTimeAsync(300);
    expect(patch).toHaveBeenCalledTimes(1);
    expect(fetch).toHaveBeenCalledWith("/api/sandbox/sbx_1", expect.objectContaining({ method: "DELETE" }));
  });

  it.each(["network", "http"])("retries a failed %s sync without another file edit", async (failure) => {
    if (failure === "network") patch.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    else patch.mockResolvedValueOnce(Response.json({ error: "unavailable" }, { status: 503 }));
    edit("changed");
    await vi.advanceTimersByTimeAsync(300);
    expect(patch).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(payloads()).toEqual([[{ path: "App.tsx", content: "changed" }], [{ path: "App.tsx", content: "changed" }]]);
    edit("changed");
    await vi.advanceTimersByTimeAsync(30_000);
    expect(patch).toHaveBeenCalledTimes(2);
  });

  it("serializes inflight edits, sends the newest state and only acknowledges the sent snapshot", async () => {
    const inflight = deferred<Response>();
    patch.mockReturnValueOnce(inflight.promise);
    edit("first");
    await vi.advanceTimersByTimeAsync(300);
    edit("intermediate");
    await vi.advanceTimersByTimeAsync(300);
    edit("latest");
    await vi.advanceTimersByTimeAsync(300);
    expect(patch).toHaveBeenCalledTimes(1);
    inflight.resolve(Response.json({ success: true }));
    await vi.advanceTimersByTimeAsync(0);
    expect(payloads()).toEqual([[{ path: "App.tsx", content: "first" }], [{ path: "App.tsx", content: "latest" }]]);
    edit("first");
    await vi.advanceTimersByTimeAsync(300);
    expect(payloads().at(-1)).toEqual([{ path: "App.tsx", content: "first" }]);
  });

  it("retries with current files when they change during a failed request", async () => {
    const inflight = deferred<Response>();
    patch.mockReturnValueOnce(inflight.promise);
    edit("first");
    await vi.advanceTimersByTimeAsync(300);
    edit("latest");
    await vi.advanceTimersByTimeAsync(300);
    inflight.resolve(Response.json({}, { status: 500 }));
    await vi.advanceTimersByTimeAsync(10_000);
    expect(payloads()).toEqual([[{ path: "App.tsx", content: "first" }], [{ path: "App.tsx", content: "latest" }]]);
  });

  it("caps retries with backoff and exposes a restartable infrastructure error", async () => {
    patch.mockRejectedValue(new TypeError("Failed to fetch"));
    edit("changed");
    await vi.advanceTimersByTimeAsync(300);
    for (const delay of [1_000, 2_000, 4_000]) {
      const before = patch.mock.calls.length;
      await vi.advanceTimersByTimeAsync(delay - 1);
      expect(patch).toHaveBeenCalledTimes(before);
      await vi.advanceTimersByTimeAsync(1);
      expect(patch).toHaveBeenCalledTimes(before + 1);
    }
    const result = render();
    expect(result.status).toBe("error");
    expect(result.errorKind).toBe("transient");
    expect(result.error).toMatch(/sync.*restart/i);
    expect(result.appError).toBeNull();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(patch).toHaveBeenCalledTimes(4);
  });

  it("cancels retries on unmount", async () => {
    patch.mockRejectedValue(new TypeError("Failed to fetch"));
    edit("changed");
    await vi.advanceTimersByTimeAsync(300);
    hooks.unmount();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(patch).toHaveBeenCalledTimes(1);
  });

  it("aborts inflight writes and drops queued writes on unmount", async () => {
    const inflight = deferred<Response>();
    patch.mockReturnValueOnce(inflight.promise);
    edit("first");
    await vi.advanceTimersByTimeAsync(300);
    const signal = patch.mock.calls[0][1]?.signal;
    edit("latest");
    await vi.advanceTimersByTimeAsync(300);
    hooks.unmount();
    expect(signal?.aborted).toBe(true);
    inflight.resolve(Response.json({ success: true }));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(patch).toHaveBeenCalledTimes(1);
  });

  it("does not let an old response acknowledge files in a restarted sandbox", async () => {
    const inflight = deferred<Response>();
    patch.mockReturnValueOnce(inflight.promise);
    edit("first");
    await vi.advanceTimersByTimeAsync(300);
    render().restart();
    edit("fresh boot");
    await vi.advanceTimersByTimeAsync(0);
    expect(render().status).toBe("running");
    inflight.resolve(Response.json({ success: true }));
    await vi.advanceTimersByTimeAsync(300);
    edit("first");
    await vi.advanceTimersByTimeAsync(300);
    expect(patch).toHaveBeenCalledTimes(2);
    expect(payloads().at(-1)).toEqual([{ path: "App.tsx", content: "first" }]);
  });

  it.each(["ERESOLVE", "ETIMEDOUT"])("hands install failure %s to the existing error path without retrying the file write", async (code) => {
    patch.mockResolvedValueOnce(Response.json({ success: true, installFailed: { exitCode: 1, code } }));
    edit("changed");
    await vi.advanceTimersByTimeAsync(300);
    const result = render();
    expect(result.terminalOutput).toContain(code);
    if (code === "ETIMEDOUT") expect(result.appError).toBeNull();
    else expect(result.appError).toMatchObject({ kind: "build", file: "package.json" });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(patch).toHaveBeenCalledTimes(1);
  });

  it("resends a reverted file after a failed sync whose write may have landed", async () => {
    edit("A");
    await vi.advanceTimersByTimeAsync(300);
    patch.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    edit("B");
    await vi.advanceTimersByTimeAsync(300);
    edit("A");
    await vi.advanceTimersByTimeAsync(300);
    expect(payloads()).toEqual([
      [{ path: "App.tsx", content: "A" }],
      [{ path: "App.tsx", content: "B" }],
      [{ path: "App.tsx", content: "A" }],
    ]);
  });

  it("reports an install failure even when files change during the reinstall", async () => {
    const inflight = deferred<Response>();
    patch.mockReturnValueOnce(inflight.promise);
    edit("first");
    await vi.advanceTimersByTimeAsync(300);
    edit("latest");
    await vi.advanceTimersByTimeAsync(300);
    inflight.resolve(Response.json({ success: true, installFailed: { exitCode: 1, code: "ERESOLVE" } }));
    await vi.advanceTimersByTimeAsync(0);
    expect(render().terminalOutput).toContain("ERESOLVE");
  });

  it.each(["disable", "restart"])("cancels pending retries on %s", async (action) => {
    patch.mockRejectedValue(new TypeError("Failed to fetch"));
    const result = edit("changed");
    await vi.advanceTimersByTimeAsync(300);
    if (action === "restart") result.restart();
    else { enabled = false; render(); }
    await vi.advanceTimersByTimeAsync(60_000);
    expect(patch).toHaveBeenCalledTimes(1);
  });
});

describe("sandbox file removals", () => {
  const named = (name: string, content = name): Doc<"files"> => ({ ...file(content), _id: name as Id<"files">, name });
  const bodies = () => patch.mock.calls.map(([, init]) => JSON.parse(String(init?.body)));
  const sync = async (...next: Doc<"files">[]) => {
    files = next;
    render();
    await vi.advanceTimersByTimeAsync(300);
  };
  const app = named("App.tsx", "boot");

  beforeEach(async () => {
    await sync(app, named("Old.tsx"));
    patch.mockClear();
  });

  it("names a deleted file once", async () => {
    await sync(app);
    await sync(named("App.tsx", "next"));
    expect(bodies()).toEqual([
      { files: [], removed: ["Old.tsx"] },
      { files: [{ path: "App.tsx", content: "next" }] },
    ]);
  });

  it("removes the old path of a rename and writes the new one", async () => {
    await sync(app, named("New.tsx", "Old.tsx"));
    expect(bodies()).toEqual([{ files: [{ path: "New.tsx", content: "Old.tsx" }], removed: ["Old.tsx"] }]);
  });

  it("retries a failed removal until the server confirms it", async () => {
    patch.mockResolvedValueOnce(Response.json({ success: false }, { status: 500 }));
    await sync(app);
    await vi.advanceTimersByTimeAsync(1_000);
    await sync(named("App.tsx", "boot"));
    expect(bodies()).toEqual([
      { files: [], removed: ["Old.tsx"] },
      { files: [], removed: ["Old.tsx"] },
    ]);
  });

  it("writes a path re-created while its removal is in flight, after the removal", async () => {
    const inflight = deferred<Response>();
    patch.mockReturnValueOnce(inflight.promise);
    await sync(app);
    await sync(app, named("Old.tsx"));
    expect(patch).toHaveBeenCalledTimes(1);
    inflight.resolve(Response.json({ success: true }));
    await vi.advanceTimersByTimeAsync(0);
    expect(bodies()[1]).toEqual({ files: [{ path: "Old.tsx", content: "Old.tsx" }] });
  });

  it("resends a file re-created after a removal that may or may not have landed", async () => {
    patch.mockRejectedValueOnce(new TypeError("offline"));
    await sync(app);
    await sync(app, named("Old.tsx"));
    expect(bodies()[1]).toEqual({ files: [{ path: "Old.tsx", content: "Old.tsx" }] });
  });
});

describe("sandbox binary files", () => {
  const picture = (name: string, blob: string) => ({
    ...file(""), _id: name as Id<"files">, name, content: undefined,
    storageId: blob, storageUrl: `https://blob/${blob}`,
  }) as unknown as Doc<"files">;
  const bodies = () => patch.mock.calls.map(([, init]) => JSON.parse(String(init?.body)));
  const sync = async (...next: Doc<"files">[]) => {
    files = next;
    render();
    await vi.advanceTimersByTimeAsync(300);
  };

  it("names a new picture once, and a text edit sends none", async () => {
    patch.mockResolvedValueOnce(Response.json({ success: true, writtenBinaries: ["logo.png"] }));
    await sync(file("boot"), picture("logo.png", "1"));
    await sync(file("edited"), picture("logo.png", "1"));
    await sync(file("edited"), picture("logo.png", "2"));
    expect(bodies()).toEqual([
      { files: [], binaries: ["logo.png"] },
      { files: [{ path: "App.tsx", content: "edited" }] },
      { files: [], binaries: ["logo.png"] },
    ]);
  });

  it("sends only the picture that failed again, and says which it was", async () => {
    patch.mockResolvedValueOnce(Response.json({ success: true, writtenBinaries: ["a.png"] }));
    await sync(file("boot"), picture("a.png", "1"), picture("b.png", "2"));
    expect(render().terminalOutput).toContain("Could not copy to the preview: b.png.");
    await sync(file("edited"), picture("a.png", "1"), picture("b.png", "2"));
    expect(bodies()[1].binaries).toEqual(["b.png"]);
  });

  it("syncs what the boot could not write", async () => {
    render().restart();
    vi.mocked(fetch).mockResolvedValueOnce(new Response([
      { type: "binaries", written: ["a.png"] },
      { type: "ready", sandboxId: "sbx_1", previewUrl: "https://preview.test" },
    ].map((event) => `${JSON.stringify(event)}\n`).join("")));
    files = [file("boot"), picture("a.png", "1"), picture("b.png", "2")];
    render();
    await vi.advanceTimersByTimeAsync(0);
    render();
    await vi.advanceTimersByTimeAsync(300);
    expect(bodies()).toEqual([{ files: [], binaries: ["b.png"] }]);
  });
});

it("says that a project is too large when the host refuses the request", async () => {
  render().restart();
  vi.mocked(fetch).mockResolvedValueOnce(new Response("Request Entity Too Large", { status: 413 }));
  render();
  await vi.advanceTimersByTimeAsync(0);
  expect(render().error).toContain("too much text for a cloud preview");
});

describe("a preview that ended", () => {
  const HOUR = 3_600_000;
  const gone = async () => Response.json({ error: "Sandbox not found", code: "sandbox_gone" }, { status: 404 });
  const posts = () => vi.mocked(fetch).mock.calls.filter(([, init]) => init?.method === "POST").length;
  const showTab = async (visibilityState = "visible") => {
    page.visibilityState = visibilityState;
    page.dispatchEvent(new Event("visibilitychange"));
    await vi.advanceTimersByTimeAsync(0);
    render();
  };
  /** Another boot, of a sandbox with `endsInMs` left; the first one's server didn't say. */
  const boot = async (endsInMs?: number) => {
    render().restart();
    readyExtra = { endsInMs };
    render();
    await vi.advanceTimersByTimeAsync(0);
    render();
    await vi.advanceTimersByTimeAsync(300);
    vi.mocked(fetch).mockClear();
  };
  const ended = { status: "ended", previewUrl: null, sandboxId: null, error: null, appError: null };

  it("says so when its time is up, asking only then", async () => {
    await boot(HOUR);
    check.mockImplementation(gone);
    await vi.advanceTimersByTimeAsync(HOUR - 1_000);
    expect(check).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(check).toHaveBeenCalledOnce();
    expect(render()).toMatchObject({ ...ended, endedByTime: true });
  });

  it("asks again at the new end when the sandbox got more time", async () => {
    await boot(HOUR);
    check.mockImplementationOnce(async () => Response.json({ status: "running", endsInMs: 300_000 }));
    await vi.advanceTimersByTimeAsync(HOUR);
    expect(render().status).toBe("running");
    check.mockImplementation(gone);
    await vi.advanceTimersByTimeAsync(300_000);
    expect(render()).toMatchObject({ ...ended, endedByTime: true });
    expect(check).toHaveBeenCalledTimes(2);
  });

  it("sets no timer for a server that doesn't say when it ends", async () => {
    await vi.advanceTimersByTimeAsync(24 * HOUR);
    expect(check).not.toHaveBeenCalled();
    expect(render().status).toBe("running");
  });

  it("notices an early end when the tab is shown again, not when it is hidden", async () => {
    await boot(HOUR);
    check.mockImplementation(gone);
    await showTab("hidden");
    expect(check).not.toHaveBeenCalled();
    await showTab();
    expect(render()).toMatchObject({ ...ended, endedByTime: false });
  });

  it("notices an early end when the view asks, and stops asking and starting anything", async () => {
    await boot(HOUR);
    check.mockImplementation(gone);
    await render().checkRunning();
    expect(render()).toMatchObject({ ...ended, endedByTime: false });
    expect(check).toHaveBeenCalledWith("/api/sandbox/sbx_1", expect.objectContaining({ cache: "no-store" }));

    edit("after the end");
    await showTab();
    await render().checkRunning();
    await vi.advanceTimersByTimeAsync(2 * HOUR);
    expect(check).toHaveBeenCalledOnce();
    expect(patch).not.toHaveBeenCalled();
    expect(posts()).toBe(0);
    expect(render().status).toBe("ended");
  });

  it.each([
    ["a proxy's 404", async () => new Response("<html>", { status: 404 })],
    ["another 404 in JSON", async () => Response.json({ error: "Not found" }, { status: 404 })],
    ["401", async () => Response.json({ error: "Unauthorized" }, { status: 401 })],
    ["429", async () => Response.json({ error: "Too many" }, { status: 429 })],
    ["502", async () => Response.json({ error: "The preview could not be checked" }, { status: 502 })],
    ["no connection", async () => { throw new TypeError("Failed to fetch"); }],
  ])("shows nothing after %s", async (_, answer) => {
    check.mockImplementation(answer);
    await showTab();
    expect(check).toHaveBeenCalledOnce();
    expect(render()).toMatchObject({ status: "running", previewUrl: "https://preview.test", error: null });
    // Nor does it block the next check.
    check.mockImplementation(gone);
    await showTab();
    expect(render().status).toBe("ended");
  });

  it("takes the app's own error down with it, so nothing offers or starts a fix", async () => {
    output = '[vite] Internal server error: Failed to resolve import "./x" from "src/App.tsx". Does the file exist?\n';
    await boot(HOUR);
    expect(render().appError).not.toBeNull();
    check.mockImplementation(gone);
    await render().checkRunning();
    expect(render()).toMatchObject(ended);
  });

  it("asks once at a time", async () => {
    const answer = deferred<Response>();
    check.mockReturnValue(answer.promise);
    void render().checkRunning();
    await showTab();
    expect(check).toHaveBeenCalledOnce();
    answer.resolve(await gone());
    await vi.advanceTimersByTimeAsync(0);
    expect(render().status).toBe("ended");
  });

  it("ends at once on a sync to a sandbox that is gone, without a retry", async () => {
    patch.mockImplementation(gone);
    edit("changed");
    await vi.advanceTimersByTimeAsync(300);
    expect(render()).toMatchObject({ ...ended, endedByTime: false });
    await vi.advanceTimersByTimeAsync(20_000);
    expect(patch).toHaveBeenCalledOnce();
  });

  it("keeps retrying a sync that a proxy answers with 404", async () => {
    patch.mockImplementationOnce(async () => new Response("<html>", { status: 404 }));
    edit("changed");
    await vi.advanceTimersByTimeAsync(300 + 1_000);
    expect(patch).toHaveBeenCalledTimes(2);
    expect(render().status).toBe("running");
  });

  it("gives a fresh preview on restart, which an old check's late answer can't end", async () => {
    const late = deferred<Response>();
    check.mockReturnValueOnce(late.promise);
    void render().checkRunning();
    readyExtra = { endsInMs: HOUR };
    render().restart();
    render();
    await vi.advanceTimersByTimeAsync(0);
    expect(render()).toMatchObject({ status: "running", previewUrl: "https://preview.test" });
    late.resolve(await gone());
    await vi.advanceTimersByTimeAsync(0);
    expect(render().status).toBe("running");
  });

  it("restarts after the end with a new boot", async () => {
    check.mockImplementation(gone);
    await render().checkRunning();
    render().restart();
    render();
    await vi.advanceTimersByTimeAsync(0);
    expect(render()).toMatchObject({ status: "running", previewUrl: "https://preview.test", sandboxId: "sbx_1" });
  });
});

describe("a preview the server can pause (#361)", () => {
  const calls = (method: string) => vi.mocked(fetch).mock.calls.filter(([, init]) => init?.method === method);
  const stream = (...events: object[]) => new Response(events.map((event) => `${JSON.stringify(event)}\n`).join(""));
  const ready = (sandboxId: string, bootId?: string) => ({ type: "ready", sandboxId, previewUrl: "https://preview.test", bootId });
  /** Restarts, with `answers` for the boots after it. */
  const restartWith = async (...answers: Response[]) => {
    vi.mocked(fetch).mockImplementation(async (_url, init) =>
      init?.method === "POST" ? answers.shift()! : Response.json({ success: true }));
    render().restart();
    render();
    await vi.advanceTimersByTimeAsync(0);
    return render();
  };

  it("names its boot when it leaves, on unmount and on tab close, but not on a Restart", async () => {
    expect((await restartWith(stream(ready("sbx_2", "boot_2")))).status).toBe("running");
    expect(calls("DELETE").map(([url]) => url)).toEqual(["/api/sandbox/sbx_1"]);

    const sendBeacon = vi.fn();
    vi.stubGlobal("navigator", { sendBeacon });
    const [, onUnload] = vi.mocked(window.addEventListener).mock.calls.filter(([type]) => type === "beforeunload").at(-1)!;
    (onUnload as () => void)();
    expect(sendBeacon).toHaveBeenCalledWith("/api/sandbox/sbx_2?_method=DELETE&leave=boot_2");

    enabled = false;
    render();
    expect(calls("DELETE").at(-1)?.[0]).toBe("/api/sandbox/sbx_2?leave=boot_2");
  });

  it("leaves as before when the server gave no boot id", () => {
    enabled = false;
    render();
    expect(calls("DELETE").map(([url]) => url)).toEqual(["/api/sandbox/sbx_1"]);
  });

  it("a Restart asks for a new sandbox, the first boot doesn't", async () => {
    await restartWith(stream(ready("sbx_2")));
    expect(calls("POST").map(([, init]) => JSON.parse(String(init?.body)).fresh)).toEqual([undefined, true]);
  });

  it("asks once more when a paused preview could not be woken, and shows no error", async () => {
    const result = await restartWith(stream({ type: "retry" }), stream(ready("sbx_3", "boot_3")));
    expect(result).toMatchObject({ status: "running", error: null, sandboxId: "sbx_3" });
    expect(calls("POST")).toHaveLength(3);
  });
});
