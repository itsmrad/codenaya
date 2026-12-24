// @vitest-environment happy-dom
import { act, createElement, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import type { Id } from "../../../../convex/_generated/dataModel";
import { GITHUB_NOT_LINKED, NO_GITHUB_REPOSITORY } from "../constants";
import { GithubIssuesDialog } from "./github-issues-dialog";

vi.mock("@clerk/nextjs", () => ({ useUser: () => ({ user: null }) }));

const fetchMock = vi.fn<(request: Request) => Promise<Response>>();
const onPick = vi.fn();
let host: HTMLDivElement;
let root: Root;

const issue = (number: number) => ({
  number, title: `Issue ${number}`, labels: ["bug", "ui"], request: `Work on ${number}`,
  url: `https://github.com/acme/app/issues/${number}`,
});
const reply = (body: object, status = 200) => fetchMock.mockImplementation(async () => Response.json(body, { status }));
const asked = async () => Promise.all(fetchMock.mock.calls.map(([request]) => request.clone().json()));
const wait = (ms = 0) => act(() => vi.advanceTimersByTimeAsync(ms));
const status = () => document.querySelector('[role="status"]')?.textContent;
const button = (text: string) => [...document.querySelectorAll("button")].find((element) => element.textContent?.startsWith(text));
const type = (input: HTMLInputElement, text: string) =>
  act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, text);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });

const Page = () => {
  const [open, setOpen] = useState(true);
  return createElement(GithubIssuesDialog, { projectId: "p1" as Id<"projects">, open, onOpenChange: setOpen, onPick });
};
const draw = async () => {
  await act(async () => root.render(createElement(Page)));
  await wait();
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", fetchMock.mockReset());
  onPick.mockReset();
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test("lists the issues with a link to each, and hands over the picked one", async () => {
  reply({ repo: "acme/app", issues: [issue(2), issue(1)], more: false });
  await draw();
  expect(status()).toBe("Open issues in acme/app");
  expect(button("Issue 2")!.textContent).toBe("Issue 2#2 · bug · ui");
  const link = document.querySelector<HTMLAnchorElement>('a[aria-label="Open #2 in GitHub"]')!;
  expect(link.href).toBe("https://github.com/acme/app/issues/2");
  expect(link.rel).toContain("noopener");

  await act(async () => button("Issue 1")!.click());
  await wait(1);
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  expect(onPick.mock.calls).toEqual([["Work on 1"]]);
});

test("searches once the typing pauses, and says when nothing matches", async () => {
  reply({ repo: "acme/app", issues: [], more: false });
  await draw();
  expect(status()).toBe("acme/app has no open issues.");
  const input = document.querySelector<HTMLInputElement>('input[aria-label="Search open issues"]')!;
  await type(input, "log");
  await type(input, "login");
  expect(status()).toBe("Loading open issues…");
  await wait(400);
  expect(await asked()).toEqual([{ projectId: "p1" }, { projectId: "p1", search: "login" }]);
  expect(status()).toBe("No open issue in acme/app has these words.");
});

test("asks for a repository when the project has none", async () => {
  reply({ error: "This project isn't linked to a GitHub repository.", code: NO_GITHUB_REPOSITORY }, 400);
  await draw();
  expect(document.body.textContent).toContain("isn't linked to a GitHub repository. Name the repository");
  const input = document.querySelector<HTMLInputElement>("#issues-repository")!;
  await type(input, "nonsense");
  await act(async () => button("Show issues")!.click());
  expect(document.querySelector('[role="alert"]')!.textContent).toContain("owner/name");

  reply({ repo: "acme/app", issues: [issue(1)], more: true });
  await type(input, "https://github.com/acme/app");
  await act(async () => button("Show issues")!.click());
  await wait();
  expect((await asked()).at(-1)).toEqual({ projectId: "p1", repo: "acme/app" });
  expect(status()).toBe("The newest open issues in acme/app. Search to find others.");
});

test("shows why it failed, and tries again", async () => {
  reply({ error: "GitHub couldn't be reached. Try again in a few minutes." }, 502);
  await draw();
  expect(document.querySelector('[role="alert"]')!.textContent).toContain("couldn't be reached");
  reply({ error: "GitHub account not connected.", code: GITHUB_NOT_LINKED }, 400);
  await act(async () => button("Try again")!.click());
  await wait();
  expect(document.querySelector('[role="alert"] a')!.textContent).toBe("Connect GitHub");
});
