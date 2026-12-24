// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ project: undefined as unknown, update: vi.fn() }));
vi.mock("../hooks/use-projects", () => ({
  useProject: () => mocks.project,
  useUpdateProjectSettings: () => mocks.update,
}));

import type { Doc, Id } from "../../../../convex/_generated/dataModel";
import { useRestartOnSetup } from "../hooks/use-restart-on-setup";
import { ProjectSetupDialog } from "./project-setup-dialog";

const projectId = "p" as Id<"projects">;
const file = (name: string, content = "") => ({ _id: name, name, type: "file", content }) as unknown as Doc<"files">;
let files: Doc<"files">[];
const onOpenChange = vi.fn();
let root: ReturnType<typeof createRoot>;
const render = () => act(async () => root.render(createElement(ProjectSetupDialog, { projectId, files, open: true, onOpenChange })));

const field = (name: string) => document.querySelector<HTMLInputElement>(`#setup-${name}`)!;
const button = (name: string) => [...document.querySelectorAll("button")].find((one) => one.textContent === name);
const type = (name: string, value: string) => act(async () => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field(name), value);
  field(name).dispatchEvent(new Event("input", { bubbles: true }));
});
const submit = () => act(async () => {
  document.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
});

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  mocks.project = { _id: projectId };
  mocks.update.mockReset().mockResolvedValue(null);
  onOpenChange.mockClear();
  files = [file("package.json", "{}"), file("vite.config.ts")];
  root = createRoot(document.body.appendChild(document.createElement("div")));
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

it("shows what Codenaya picks for the empty fields", async () => {
  await render();
  expect(["installCommand", "devCommand", "buildCommand", "port"].map((name) => field(name).placeholder)).toEqual([
    "npm install", "npm run dev -- --host 0.0.0.0", "npx vite build", "Found automatically",
  ]);
  expect(button("Save and restart")!.disabled).toBe(true);
  expect(button("Use automatic")).toBeUndefined();
});

it("ignores an override from before automatic commands", async () => {
  mocks.project = { _id: projectId, settings: { devCommand: "npm run old" } };
  await render();
  expect(field("devCommand").value).toBe("");
});

it("saves the filled fields and closes", async () => {
  await render();
  await type("devCommand", " pnpm dev ");
  await type("port", "5000");
  await submit();
  expect(mocks.update).toHaveBeenCalledExactlyOnceWith({ id: projectId, settings: { devCommand: "pnpm dev", port: 5000 } });
  expect(onOpenChange).toHaveBeenCalledWith(false);
});

it("says what is wrong instead of saving, and stays open when a save fails", async () => {
  await render();
  await type("port", "abc");
  await submit();
  expect(document.querySelector('[role="alert"]')!.textContent).toContain("1 to 65535");
  expect(mocks.update).not.toHaveBeenCalled();
  mocks.update.mockRejectedValue(new Error("Server Error"));
  await type("port", "5000");
  await submit();
  expect(document.querySelector('[role="alert"]')!.textContent).toBe("Unable to save the commands");
  expect(onOpenChange).not.toHaveBeenCalled();
});

it("says who set the commands and when they worked, and goes back to automatic", async () => {
  mocks.project = { _id: projectId, settings: { devCommand: "pnpm dev", setBy: "agent", workedAt: Date.now() - 3_600_000 } };
  await render();
  expect(document.body.textContent).toContain("Found and tested by the agent. Last worked about 1 hour ago.");
  await act(async () => button("Use automatic")!.click());
  expect(mocks.update).toHaveBeenCalledExactlyOnceWith({ id: projectId, settings: {} });
});

it("restarts the preview when the commands change, not on load or when they only worked again", async () => {
  const restart = vi.fn();
  const Probe = () => {
    useRestartOnSetup(projectId, restart);
    return null;
  };
  const show = (project: unknown) => {
    mocks.project = project;
    return act(async () => root.render(createElement(Probe, { key: "probe", project } as object)));
  };
  await show(undefined);
  await show({ settings: { devCommand: "a", setBy: "user" } });
  await show({ settings: { devCommand: "a", setBy: "user", workedAt: 5 } });
  expect(restart).not.toHaveBeenCalled();
  await show({ settings: { devCommand: "b", setBy: "agent" } });
  expect(restart).toHaveBeenCalledTimes(1);
  await show({});
  expect(restart).toHaveBeenCalledTimes(2);
});
