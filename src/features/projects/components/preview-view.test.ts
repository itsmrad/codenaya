import { getFunctionName } from "convex/server";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  results: {} as Record<string, unknown>,
  // One array for every render, as the query returns.
  files: [{ _id: "f", name: "package.json", type: "file", content: "{}" }],
  useSandbox: vi.fn(),
}));
vi.mock("convex/react", async (original) => ({
  ...(await original<object>()),
  useQuery: (query: Parameters<typeof getFunctionName>[0], args: unknown) =>
    args === "skip" ? undefined : mocks.results[getFunctionName(query)],
  useQueries: (queries: Record<string, { query: Parameters<typeof getFunctionName>[0] }>) =>
    Object.fromEntries(Object.entries(queries).map(([key, { query }]) => [key, mocks.results[getFunctionName(query)]])),
  useMutation: () => () => undefined,
}));
vi.mock("next/navigation", () => ({ usePathname: () => "/projects/p", useSearchParams: () => new URLSearchParams() }));
vi.mock("@/features/sandbox-preview/hooks/use-sandbox", () => ({ useSandbox: mocks.useSandbox }));
vi.mock("../hooks/use-files", () => ({ useFilesWithContent: () => mocks.files }));

import type { Id } from "../../../../convex/_generated/dataModel";
import { PreviewView } from "./preview-view";

const render = (firstBuild: boolean) =>
  renderToStaticMarkup(createElement(PreviewView, {
    projectId: "p" as Id<"projects">, firstBuild, visible: true, onOpenEnvVars: () => {}, onElementPicked: () => {}, onOpenFile: () => {}, onShowChat: () => {},
  }));
const booted = () => mocks.useSandbox.mock.lastCall?.[0].enabled;

beforeEach(() => {
  mocks.useSandbox.mockReset().mockReturnValue({
    status: "idle", previewUrl: null, error: null, errorKind: null, appError: null, phase: null, terminalOutput: "",
    restart: () => {}, recoverDevServer: () => {},
  });
  mocks.results = {
    "conversations:getRunState": { isRunning: true, firstBuild: true },
    "conversations:getActiveRun": {
      messageId: "m", firstBuild: true,
      steps: [{ id: "w", kind: "tool", tool: "writeFiles", targets: ["src/hero.tsx"], status: "done", startedAt: 1, endedAt: 2 }],
    },
  };
});

it("lists the files the live run wrote while the first build runs", () => {
  expect(render(true)).toContain("src/hero.tsx");
});

it("shows the app's last picture while the preview starts, and the steps without one (#361)", () => {
  mocks.results = {};
  mocks.useSandbox.mockReturnValue({ ...mocks.useSandbox(), status: "installing", phase: "install" });
  expect(render(false)).toContain("Install dependencies");
  mocks.results["projectPictures:cover"] = new Error("not deployed yet");
  expect(render(false)).toContain("Install dependencies");
  mocks.results["projectPictures:cover"] = "https://files.test/cover";
  const html = render(false);
  expect(html).toContain('src="https://files.test/cover"');
  expect(html).toContain("Installing dependencies. This is a picture from the agent");
});

it("holds the sandbox until the shell's run state is in, which sets firstBuild", () => {
  mocks.results["conversations:getRunState"] = undefined;
  render(false);
  expect(booted()).toBe(false);
  mocks.results["conversations:getRunState"] = { isRunning: true, firstBuild: false };
  render(false);
  expect(booted()).toBe(true);
});

it("boots at once on an untouched starter of a pending first build, and waits for the files to settle otherwise (#338)", () => {
  const packageJson = mocks.files;
  const page = { _id: "a", name: "App.tsx", type: "file", content: '<h1 className="tracking-tight">App</h1>', updatedAt: 1_005 };
  const project = { _creationTime: 1_000, firstBuildPending: true };
  const bootedWith = (state: object, files: object[]) => {
    mocks.results["projects:getById"] = state;
    mocks.files = files as typeof mocks.files;
    render(true);
    return booted();
  };
  try {
    const seeded = packageJson.map((file) => ({ ...file, updatedAt: 1_005 }));
    expect(bootedWith(project, [...seeded, page])).toBe(true);
    expect(bootedWith({ _creationTime: 1_000 }, [...seeded, page])).toBe(false);
    expect(bootedWith(project, [...seeded, page, { ...page, _id: "b", name: "hero.tsx", content: "x", updatedAt: 9_000 }])).toBe(false);
  } finally {
    mocks.files = packageJson;
  }
});

it.each([
  [true, "Previews stop after an hour. Your files are saved."],
  [false, "This preview is no longer running. Your files are saved."],
])("says that a preview ended (by its time limit: %s) with one way to start it again", (endedByTime, reason) => {
  mocks.useSandbox.mockReturnValue({ ...mocks.useSandbox(), status: "ended", endedByTime });
  // Not hidden by the first build's card.
  const html = render(true);
  expect(html).toContain("Preview ended");
  expect(html).toContain(reason);
  expect(html).toContain("Restart preview");
  expect(html).not.toContain("src/hero.tsx");
  expect(html).not.toContain("<iframe");
  expect(html).not.toContain("Use in-browser preview");
  expect(html).not.toContain(">Running<");
});
