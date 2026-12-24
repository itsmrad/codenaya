import { beforeEach, expect, test, vi } from "vitest";
import type { ReactElement } from "react";
import { HTTPError } from "ky";
import type { Id } from "../../../../convex/_generated/dataModel";

import { toast } from "sonner";

import { Alert } from "@/components/ui/alert";
import { GITHUB_NOT_LINKED } from "../constants";
import { ExportPopover } from "./export-popover";
import { GithubNotLinkedAlert } from "./github-not-linked-alert";
import { PullRequestDialog } from "./pull-request-dialog";

const mocks = vi.hoisted(() => ({
  post: vi.fn(),
  toastError: vi.fn(),
  states: [] as unknown[],
  cursor: 0,
  refs: [] as { current: unknown }[],
  refCursor: 0,
  project: {
    exportStatus: "completed" as "completed" | "failed",
    exportRepoUrl: "https://github.com/acme/app",
    githubSync: { repo: "acme/app", branch: "main" },
  },
}));

vi.mock("react", async (original) => {
  const actual = await original<typeof import("react")>();
  const useState = (initial: unknown) => {
    const index = mocks.cursor++;
    if (!(index in mocks.states)) mocks.states[index] = initial;
    return [
      mocks.states[index],
      (value: unknown) => {
        mocks.states[index] = value;
      },
    ];
  };
  const useRef = (initial: unknown) => {
    const index = mocks.refCursor++;
    if (!(index in mocks.refs)) mocks.refs[index] = { current: initial };
    return mocks.refs[index];
  };
  // Called as a plain function: nothing is mounted for an id or an effect to belong to.
  const useId = () => "note";
  const useEffect = () => {};
  return {
    ...actual,
    useState,
    useRef,
    default: { ...actual, useState, useRef, useId, useEffect },
  };
});
vi.mock("ky", async (original) => ({
  ...(await original<typeof import("ky")>()),
  default: { post: mocks.post },
}));
vi.mock("../hooks/use-projects", () => ({
  useProject: () => mocks.project,
  useUnpushedRuns: () => ({ count: 1, running: false, more: false }),
}));
vi.mock("@/features/security/hooks/use-security-gate", () => ({
  useSecurityGate: () => ({
    checking: false,
    pending: null,
    dismiss: () => {},
    guard: (proceed: (acknowledged: boolean) => unknown) => proceed(false),
  }),
}));
vi.mock("@/lib/command-palette", () => ({ useProjectCommands: () => {} }));
vi.mock("../hooks/use-download-zip", () => ({
  useDownloadZip: () => ({ gate: { pending: null, dismiss: () => {} } }),
}));
vi.mock("@tanstack/react-form", () => ({
  useForm: () => ({ Field: () => null, Subscribe: () => null, handleSubmit: () => {} }),
}));
vi.mock("sonner", () => ({ toast: { error: mocks.toastError, success: vi.fn() } }));

type Element = ReactElement<Record<string, unknown>>;
function elements(node: unknown): Element[] {
  if (!node || typeof node !== "object" || !("props" in node)) return [];
  const element = node as Element;
  return [element, ...[element.props.children].flat().flatMap(elements)];
}
function render() {
  mocks.cursor = 0;
  mocks.refCursor = 0;
  return elements(ExportPopover({ projectId: "project" as Id<"projects"> }));
}

const setPopover = (open: boolean) => {
  (render().find((element) => typeof element.props.onOpenChange === "function")!.props
    .onOpenChange as (open: boolean) => void)(open);
};
const openPopover = () => setPopover(true);
const popoverIsOpen = () =>
  render().find((element) => typeof element.props.onOpenChange === "function")!.props.open;

/** A request that stays open until `reject` is called. */
const pending = () => {
  let reject!: (error: unknown) => void;
  const reply = { json: () => new Promise((_, fail) => { reject = fail; }) };
  return { reply, reject: (error: unknown) => reject(error) };
};

const notLinked = () =>
  new HTTPError(
    new Response(JSON.stringify({ ok: false, code: GITHUB_NOT_LINKED }), { status: 400 }),
    new Request("https://example.test"),
    {} as never
  );

const click = async (label: string) => {
  (render().find((element) => element.props.children === label)!.props.onClick as () => void)();
  await vi.waitFor(() => expect(mocks.post).toHaveBeenCalled());
};

const refused = (status: number, error: string) =>
  new HTTPError(
    new Response(JSON.stringify({ ok: false, error }), { status }),
    new Request("https://example.test"),
    {} as never
  );

beforeEach(() => {
  mocks.states = [];
  mocks.refs = [];
  mocks.post.mockReset();
  mocks.toastError.mockReset();
  mocks.project.exportStatus = "completed";
});

test("a not-linked draft shows only the connect alert in the popover", async () => {
  mocks.post.mockReturnValue({ json: async () => { throw notLinked(); } });
  await click("Open pull request");
  await vi.waitFor(() => expect(render().some((element) => element.type === GithubNotLinkedAlert)).toBe(true));
  const tree = render();
  expect(tree.some((element) => element.type === GithubNotLinkedAlert)).toBe(true);
  expect(tree.filter((element) => element.type === Alert && element.props.variant === "destructive")).toHaveLength(0);
});

test("a not-linked update with no dialog shows only the connect alert", async () => {
  mocks.post
    .mockReturnValueOnce({ json: async () => ({ open: {} }) })
    .mockReturnValueOnce({ json: async () => { throw notLinked(); } });
  await click("Open pull request");
  await vi.waitFor(() => expect(mocks.post).toHaveBeenCalledTimes(2));
  await vi.waitFor(() => expect(render().some((element) => element.type === GithubNotLinkedAlert)).toBe(true));
  expect(render().filter((element) => element.type === Alert && element.props.variant === "destructive")).toHaveLength(0);
});

test("a not-linked send still puts the advice in the dialog", async () => {
  mocks.post
    .mockReturnValueOnce({ json: async () => ({ title: "Title", body: "Body" }) })
    .mockReturnValueOnce({ json: async () => { throw notLinked(); } });
  await click("Open pull request");
  await vi.waitFor(() => expect(render().find((element) => element.type === PullRequestDialog)?.props.draft).toBeTruthy());
  const dialog = render().find((element) => element.type === PullRequestDialog)!;
  await (dialog.props.onSubmit as (value: { title: string; body: string; acknowledged: boolean }) => Promise<void>)({
    title: "Title",
    body: "Body",
    acknowledged: false,
  });
  await vi.waitFor(() =>
    expect(render().find((element) => element.type === PullRequestDialog)?.props.error).toBe(
      "Connect your GitHub account in your account settings, then try again."
    )
  );
});

test("a failed draft toasts when the popover is closed, and only alerts when it is open", async () => {
  const failure = refused(409, "Nothing to send: main already has these files.");
  const draft = pending();
  mocks.post.mockReturnValueOnce(draft.reply);
  openPopover();
  await click("Open pull request");
  setPopover(false);
  draft.reject(failure);
  await vi.waitFor(() =>
    expect(toast.error).toHaveBeenCalledWith("Nothing to send: main already has these files.")
  );

  mocks.toastError.mockReset();
  mocks.states = [];
  mocks.refs = [];
  mocks.post.mockReturnValueOnce({ json: async () => { throw failure; } });
  openPopover();
  await click("Open pull request");
  await vi.waitFor(() =>
    expect(render().some((element) => element.type === Alert && element.props.variant === "destructive")).toBe(
      true
    )
  );
  expect(toast.error).not.toHaveBeenCalled();
});

test("a draft that fails after Retry closed the popover still toasts", async () => {
  const draft = pending();
  mocks.post.mockReturnValueOnce(draft.reply).mockResolvedValueOnce({});
  openPopover();
  await click("Open pull request");
  mocks.project.exportStatus = "failed";
  await click("Retry");
  await vi.waitFor(() => expect(popoverIsOpen()).toBe(false));

  draft.reject(refused(409, "Nothing to send: main already has these files."));

  await vi.waitFor(() =>
    expect(toast.error).toHaveBeenCalledWith("Nothing to send: main already has these files.")
  );
});

test("a pull can't start while a pull request is being prepared, which would hide its error", async () => {
  const pull = () => render().find((element) => element.props.children === "Pull from GitHub")!;
  const draft = pending();
  mocks.post.mockReturnValueOnce(draft.reply);
  openPopover();
  expect(pull().props["aria-disabled"]).toBe(false);
  await click("Open pull request");
  expect(pull().props["aria-disabled"]).toBe(true);

  draft.reject(refused(409, "Nothing to send: main already has these files."));
  await vi.waitFor(() => expect(pull().props["aria-disabled"]).toBe(false));
});

test("starting a push clears the last pull request error", async () => {
  mocks.post.mockReturnValueOnce({
    json: async () => {
      throw refused(429, "Too many requests. Try again in 9 second(s).");
    },
  });
  openPopover();
  await click("Open pull request");
  await vi.waitFor(() =>
    expect(render().some((element) => element.type === Alert && element.props.variant === "destructive")).toBe(
      true
    )
  );

  mocks.post.mockReturnValueOnce({ json: async () => ({}) });
  await click("Push changes");
  await vi.waitFor(() =>
    expect(render().filter((element) => element.type === Alert && element.props.variant === "destructive")).toHaveLength(
      0
    )
  );
});

test("a lost send reply says the pull request may already have gone", async () => {
  mocks.post
    .mockReturnValueOnce({ json: async () => ({ title: "Title", body: "Body" }) })
    .mockReturnValueOnce({
      json: async () => {
        throw new Error("network");
      },
    });
  openPopover();
  await click("Open pull request");
  await vi.waitFor(() => expect(render().find((element) => element.type === PullRequestDialog)?.props.draft).toBeTruthy());
  const dialog = render().find((element) => element.type === PullRequestDialog)!;
  await (dialog.props.onSubmit as (value: { title: string; body: string; acknowledged: boolean }) => Promise<void>)({
    title: "Title",
    body: "Body",
    acknowledged: false,
  });
  await vi.waitFor(() =>
    expect(render().find((element) => element.type === PullRequestDialog)?.props.error).toBe(
      "The pull request may have been sent. Check the export panel before trying again."
    )
  );
});

test("the popover buttons stay disabled while an update is sending", async () => {
  let finish!: (value: unknown) => void;
  mocks.post
    .mockReturnValueOnce({ json: async () => ({ open: {} }) })
    .mockReturnValueOnce({
      json: () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    });
  openPopover();
  await click("Open pull request");
  await vi.waitFor(() => expect(mocks.post).toHaveBeenCalledTimes(2));
  const disabled = () =>
    ["Push changes", "Sending to the pull request...", "Open pull request", "Pull from GitHub"].flatMap(
      (label) => render().find((element) => element.props.children === label)?.props["aria-disabled"] ?? []
    );
  await vi.waitFor(() => expect(disabled()).toEqual([true, true, true]));
  finish({});
  await vi.waitFor(() => expect(disabled()).toEqual([false, false, false]));
});
