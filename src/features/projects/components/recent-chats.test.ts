// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { RecentChats } from "./recent-chats";

const data = vi.hoisted(() => ({ recent: undefined as unknown }));
vi.mock("convex/react", async (original) => ({
  ...(await original<typeof import("convex/react")>()),
  useQueries: () => ({ recent: data.recent }),
}));
vi.mock("./project-actions", () => ({ DeleteProjectDialog: () => null, ProjectActionsMenu: () => null, RenameProjectDialog: () => null }));

const chat = (id: string, fields: object = {}) => ({
  conversationId: id, projectId: "p1", title: `Chat ${id}`, projectName: "Shop", updatedAt: 1, running: false, paused: false, ...fields,
});

let root: Root;
let host: HTMLElement;
const show = async (recent: unknown) => {
  data.recent = recent;
  await act(async () => root.render(createElement(RecentChats)));
};
const links = () => [...host.querySelectorAll("a")];

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers({ now: 1_000_000 });
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("shows nothing while loading, after a failure, or with a single quiet chat", async () => {
  for (const recent of [undefined, new Error("no such function"), [], [chat("a")], [chat("a", { running: true })]]) {
    await show(recent);
    expect(host.innerHTML).toBe("");
  }
});

it("links each row to its chat, and says which project it is in and what it waits for", async () => {
  await show([chat("a", { paused: true }), chat("b", { running: true }), chat("c")]);
  expect(host.querySelector("h3")?.textContent).toBe("Recent chats");
  expect(links().map((link) => link.getAttribute("href"))).toEqual([
    "/projects/p1?chat=a", "/projects/p1?chat=b", "/projects/p1?chat=c",
  ]);
  expect(links().map((link) => link.textContent)).toEqual([
    expect.stringMatching(/^Chat aQueue pausedShop.* ago$/),
    expect.stringMatching(/^Chat bRunningShop.* ago$/),
    expect.stringMatching(/^Chat cShop.* ago$/),
  ]);
});

it("shows a single chat that needs the user, until its question expires", async () => {
  await show([chat("a", { running: true, approvalExpiresAt: 1_002_000 })]);
  expect(links()[0].textContent).toContain("Needs you");
  await act(async () => vi.advanceTimersByTime(3_000));
  expect(links()).toHaveLength(0);
});
