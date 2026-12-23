import { beforeEach, expect, test, vi } from "vitest";
import type { ReactElement } from "react";
import { HTTPError } from "ky";
import type { Id } from "../../../../convex/_generated/dataModel";

import { Alert } from "@/components/ui/alert";
import { GITHUB_NOT_LINKED } from "../constants";
import { ExportPopover } from "./export-popover";
import { GithubNotLinkedAlert } from "./github-not-linked-alert";
import { PullRequestDialog } from "./pull-request-dialog";

const mocks = vi.hoisted(() => ({
  post: vi.fn(),
  states: [] as unknown[],
  cursor: 0,
  project: {
    exportStatus: "completed" as const,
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
  const useRef = (initial: unknown) => ({ current: initial });
  return {
    ...actual,
    useState,
    useRef,
    default: { ...actual, useState, useRef },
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
vi.mock("@tanstack/react-form", () => ({
  useForm: () => ({ Field: () => null, Subscribe: () => null, handleSubmit: () => {} }),
}));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

type Element = ReactElement<Record<string, unknown>>;
function elements(node: unknown): Element[] {
  if (!node || typeof node !== "object" || !("props" in node)) return [];
  const element = node as Element;
  return [element, ...[element.props.children].flat().flatMap(elements)];
}
function render() {
  mocks.cursor = 0;
  return elements(ExportPopover({ projectId: "project" as Id<"projects"> }));
}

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

beforeEach(() => {
  mocks.states = [];
  mocks.post.mockReset();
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
