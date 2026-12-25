// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { getFunctionName, type FunctionReference } from "convex/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import type { Doc } from "../../../../convex/_generated/dataModel";
import { FirstRunChecklist } from "./first-run-checklist";

const clerk = vi.hoisted(() => ({ externalAccounts: [] as unknown[] }));
vi.mock("@clerk/nextjs", () => ({ useUser: () => ({ user: { id: "user_1", externalAccounts: clerk.externalAccounts } }) }));
const hosting = vi.hoisted(() => ({ live: false }));
vi.mock("convex/react", () => ({
  useQuery: (query: FunctionReference<"query">) => (getFunctionName(query) === "hosting:hasLiveSite" ? hosting.live : []),
}));

let root: Root;
let host: HTMLElement;
const onCreate = vi.fn();
const render = async (projects: unknown[]) => {
  await act(async () => root.render(createElement(FirstRunChecklist, { projects: projects as Doc<"projects">[], onCreate })));
  return (label: string) => [...host.querySelectorAll("li")].find((item) => item.textContent!.startsWith(label))!;
};

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {} });
  onCreate.mockClear();
  clerk.externalAccounts = [];
  hosting.live = false;
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

it("walks a first visit: the first step leads to the box, and steps that need an app lead nowhere yet", async () => {
  const step = await render([]);
  expect(host.textContent).toContain("0 of 5 done");

  const create = step("Create your first app").querySelector("button")!;
  create.click();
  expect(onCreate).toHaveBeenCalledOnce();
  const hint = document.getElementById(create.getAttribute("aria-describedby")!);
  expect(hint?.textContent).toMatch(/Describe it/);

  expect(step("Connect GitHub").querySelector("a")!.getAttribute("href")).toBe("/settings/account");
  for (const label of ["Open the preview", "Publish or export"]) {
    expect(step(label).querySelector("a, button")).toBeNull();
  }
});

it("links the steps to the first app, without the explanations", async () => {
  const step = await render([{ _id: "p1" }]);
  expect(step("Create your first app").dataset.done).toBe("true");
  expect(step("Open the preview").querySelector("a")!.getAttribute("href")).toBe("/projects/p1?view=preview");
  expect(host.querySelector("li p")).toBeNull();
});

it("counts an app at the user's own address as published", async () => {
  expect((await render([{ _id: "p1" }]))("Publish or export").dataset.done).toBe("false");
  hosting.live = true;
  expect((await render([{ _id: "p1", name: "again" }]))("Publish or export").dataset.done).toBe("true");
});

it("keeps GitHub open after a failed attempt, and says what to do", async () => {
  clerk.externalAccounts = [{ provider: "github", verification: { status: "failed", error: { code: "oauth_access_denied" } } }];
  const step = await render([{ _id: "p1" }]);
  expect(step("Connect GitHub").dataset.done).toBe("false");
  expect(step("Connect GitHub").querySelector("p")!.textContent).toMatch(/Try again/);

  clerk.externalAccounts = [{ provider: "github", verification: { status: "verified", error: null } }];
  expect((await render([{ _id: "p1" }]))("Connect GitHub").dataset.done).toBe("true");
});
