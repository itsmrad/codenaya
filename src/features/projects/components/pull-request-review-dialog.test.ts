// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

const mocks = vi.hoisted(() => ({ ask: vi.fn() }));
vi.mock("../utils/ask-github", () => ({ askGithub: mocks.ask }));
vi.mock("./github-checks-status", () => ({ GithubChecksStatus: () => null }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import type { Id } from "../../../../convex/_generated/dataModel";
import type { PullRequestDetails } from "../pull-request-review";
import { PullRequestReviewDialog } from "./pull-request-review-dialog";

const HEAD = "a".repeat(40);
const PULL: PullRequestDetails = {
  number: 7, title: "Add a page", url: "https://github.com/acme/app/pull/7", body: "What it does", state: "open",
  base: "main", branch: "codenaya-pr-x", headSha: HEAD, author: "ann", byViewer: false, commits: 2, changedFiles: 0,
  review: null, merge: "ready", method: "merge", autoMerge: false, canChangeAutoMerge: false,
  comments: [], threads: [], more: false, files: [],
};
let host: HTMLDivElement;
let root: Root;

const button = (name: string) => {
  const found = [...document.querySelectorAll("button")].find((element) => element.textContent?.trim() === name);
  if (!found) throw new Error(`No button "${name}"`);
  return found;
};
const draw = async (pull: PullRequestDetails) => {
  mocks.ask.mockImplementation(async (url: string) =>
    url.endsWith("/action") ? { data: {} } : { data: { open: [{ number: 7, title: pull.title }], pull } });
  await act(async () => root.render(createElement(PullRequestReviewDialog, {
    projectId: "p1" as Id<"projects">, number: 7, onClose: () => {},
  })));
};
const actions = () => mocks.ask.mock.calls.filter(([url]) => url.endsWith("/action")).map(([, body]) => body.action);

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  mocks.ask.mockReset();
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

test("merges only after a confirm that names the branch", async () => {
  await draw(PULL);
  await act(async () => button("Merge").click());
  expect(actions()).toEqual([]);
  expect(document.querySelector('[role="alertdialog"]')?.textContent).toContain("Merge into main?");

  await act(async () => button("Merge into main").click());
  expect(actions()).toEqual([{ type: "merge", headSha: HEAD, base: "main", method: "merge" }]);
});

test("offers no merge while there are conflicts, and says so", async () => {
  await draw({ ...PULL, merge: "conflicts" });
  expect(button("Merge").disabled).toBe(true);
  expect(document.body.textContent).toContain("It conflicts with main.");
});

test("has no approve button on the user's own pull request", async () => {
  await draw({ ...PULL, byViewer: true });
  expect(() => button("Approve")).toThrow();
  expect(document.body.textContent).toContain("GitHub lets only others approve it");
});
