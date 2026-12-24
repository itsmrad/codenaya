// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import type { Id } from "../../../../convex/_generated/dataModel";
import { ExportPopover } from "./export-popover";

/** The GitHub panel really rendered: which button says what, why Pull waits, and where the keyboard is. */
const harness = vi.hoisted(() => ({
  post: vi.fn<(url: string) => { json: () => Promise<unknown> }>(),
  project: {} as Record<string, unknown>,
  unpushed: { count: 1, running: false, more: false },
}));

vi.mock("ky", async (original) => ({
  ...(await original<typeof import("ky")>()),
  default: { post: harness.post },
}));
vi.mock("../hooks/use-projects", () => ({
  useProject: () => harness.project,
  useUnpushedRuns: () => harness.unpushed,
}));
vi.mock("@/features/conversations/hooks/use-queue-chat-message", () => ({ useQueueChatMessage: () => () => {} }));
vi.mock("@/lib/command-palette", () => ({ useProjectCommands: () => {} }));
vi.mock("./download-zip-button", () => ({ DownloadZipButton: () => null }));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

/** How each route answers. One left out never does. */
let replies: Record<string, unknown>;
const SCAN = "/api/projects/security-scan";
const DRAFT = "/api/github/push/draft";
const PUSH = "/api/github/push";

let host: HTMLDivElement;
let root: Root;
const draw = () =>
  act(async () => root.render(createElement(ExportPopover, { projectId: "p1" as Id<"projects"> })));
/** Lets dialogs mount, unmount and hand focus on. */
const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 20)));
const buttons = () => [...document.querySelectorAll("button")];
const button = (name: string) => {
  const found = buttons().find((element) => (element.getAttribute("aria-label") ?? element.textContent?.trim()) === name);
  if (!found) throw new Error(`No button "${name}" in ${buttons().map((element) => element.textContent).join(" | ")}`);
  return found;
};
/** As the keyboard does it: focus is on the button when it is pressed. */
const press = async (name: string) => {
  const target = button(name);
  await act(async () => {
    target.focus();
    target.click();
  });
  await settle();
};
const describedBy = (element: HTMLElement) =>
  (element.getAttribute("aria-describedby") ?? "")
    .split(" ")
    .map((id) => document.getElementById(id)?.textContent ?? "")
    .join(" ");
const panel = () => document.querySelector('[data-slot="popover-content"]')!;
const waits = (element: HTMLButtonElement) => element.getAttribute("aria-disabled") === "true";

const open = async () => {
  await draw();
  await press("Export (unpushed changes)");
};

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  harness.project = {
    name: "app",
    exportStatus: "completed",
    exportRepoUrl: "https://github.com/acme/app",
    githubSync: { repo: "acme/app", branch: "main" },
  };
  harness.unpushed = { count: 1, running: false, more: false };
  replies = { [SCAN]: { findings: [] } };
  harness.post.mockReset();
  harness.post.mockImplementation((url) => ({
    json: async () => {
      if (!(url in replies)) return new Promise(() => {});
      const reply = replies[url];
      if (reply instanceof Error) throw reply;
      return reply;
    },
  }));
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

test("a pull request being prepared shows on its own button, and Push keeps its label", async () => {
  delete replies[SCAN];
  await open();
  await press("Open pull request");
  expect(button("Checking for secrets...")).toBe(document.activeElement);
  expect(button("Push changes")).toBeTruthy();
});

test("then it says it is preparing, and keeps the keyboard", async () => {
  await open();
  await press("Open pull request");
  const pressed = button("Preparing pull request...");
  expect(button("Push changes")).toBeTruthy();
  // A disabled button would lose focus in a browser.
  expect(pressed.disabled).toBe(false);
  expect(waits(pressed)).toBe(true);
  expect(document.activeElement).toBe(pressed);
});

test("an update being sent says so on the pressed button", async () => {
  harness.project.githubSync = { repo: "acme/app", branch: "main", pullRequest: { number: 3, url: "https://x.test" } };
  replies[DRAFT] = { open: {} };
  await open();
  await press("Update pull request");
  expect(button("Sending to the pull request...")).toBe(document.activeElement);
  expect(button("Push changes")).toBeTruthy();
});

test("a secret check for Push shows on Push only", async () => {
  delete replies[SCAN];
  await open();
  await press("Push changes");
  expect(button("Checking for secrets...")).toBe(document.activeElement);
  expect(button("Open pull request")).toBeTruthy();
});

test.each([
  ["Push changes", "Pull is paused: a push is in progress."],
  ["Open pull request", "Pull is paused: a pull request is in progress."],
  ["Pull from GitHub", "Pull is paused: a pull is already in progress."],
])("after %s, Pull says why it waits and starts nothing", async (name, reason) => {
  await open();
  expect(describedBy(button("Pull from GitHub"))).toBe("");
  await press(name);
  const pull = button("Pull from GitHub");
  expect(describedBy(pull)).toContain(reason);
  expect(waits(pull)).toBe(true);
  expect(pull.disabled).toBe(false);
  const calls = harness.post.mock.calls.length;
  await press("Pull from GitHub");
  expect(harness.post.mock.calls.length).toBe(calls);
});

test("while an agent runs, the note covers pull and describes its button", async () => {
  harness.unpushed = { count: 1, running: true, more: false };
  await open();
  expect(describedBy(button("Pull from GitHub"))).toContain("Push or pull once it finishes.");
  await press("Pull from GitHub");
  expect(harness.post).not.toHaveBeenCalled();
});

test("the keyboard stays on the button when preparing fails", async () => {
  replies[DRAFT] = new Error("offline");
  await open();
  await press("Open pull request");
  expect(document.body.textContent).toContain("Unable to prepare the pull request");
  expect(document.activeElement).toBe(button("Open pull request"));
});

test("after the secret findings are closed, the keyboard is back on the button", async () => {
  replies[SCAN] = { findings: [{ file: "a.ts", line: 1, rule: "secret" }] };
  await open();
  await press("Open pull request");
  expect(document.querySelector('[role="dialog"]:not([data-slot="popover-content"])')).not.toBeNull();
  await press("Close");
  expect(document.activeElement).toBe(button("Open pull request"));
});

test("when the panel changes view under the button, the keyboard stays in the panel", async () => {
  await open();
  await press("Open pull request");
  harness.project = { ...harness.project, exportStatus: "exporting" };
  await draw();
  await settle();
  expect(document.activeElement).toBe(panel());
});

test("after a send from the dialog, the keyboard is in the panel even if it is already syncing", async () => {
  replies[DRAFT] = { title: "Title", body: "Body" };
  replies[PUSH] = {};
  await open();
  await press("Open pull request");
  harness.project = { ...harness.project, exportStatus: "exporting" };
  await press("Create pull request");
  await draw();
  await settle();
  expect(document.activeElement).toBe(panel());
});

test("Try again hands the keyboard to the pull request button", async () => {
  const { HTTPError } = await import("ky");
  replies[DRAFT] = new HTTPError(
    new Response(JSON.stringify({ error: "GitHub didn't answer" }), { status: 502 }),
    new Request("https://example.test"),
    {} as never,
  );
  await open();
  await press("Open pull request");
  delete replies[DRAFT];
  await press("Try again");
  expect(document.activeElement).toBe(button("Preparing pull request..."));
});

test("the dialog's create button keeps the keyboard while it sends, and sends once", async () => {
  replies[DRAFT] = { title: "Title", body: "Body" };
  await open();
  await press("Open pull request");
  await press("Create pull request");
  const sending = button("Sending...");
  expect(sending.disabled).toBe(false);
  expect(waits(sending)).toBe(true);
  expect(document.activeElement).toBe(sending);
  await press("Sending...");
  expect(harness.post.mock.calls.filter(([url]) => url === PUSH)).toHaveLength(1);
});
