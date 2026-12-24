// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import type { Id } from "../../../../../convex/_generated/dataModel";
import { FileExplorer } from "./index";

const upload = vi.fn(async () => {});
const notify = vi.hoisted(() => Object.assign(vi.fn(), { error: vi.fn() }));
vi.mock("sonner", () => ({ toast: notify }));
vi.mock("convex/react", () => ({ useMutation: () => vi.fn() }));
vi.mock("../../hooks/use-projects", () => ({ useProject: () => ({ name: "Project" }) }));
vi.mock("../../hooks/use-files", () => ({
  isOptimisticFileId: () => false,
  useFolderContents: () => [{ _id: "folder", name: "public", type: "folder", projectId: "project" }],
  useCreateFile: () => vi.fn(),
  useCreateFolder: () => vi.fn(),
}));
vi.mock("@/features/editor/hooks/use-editor", () => ({ useEditor: () => ({ openFile: vi.fn() }) }));
vi.mock("./tree", async () => {
  const { TreeItemWrapper } = await import("./tree-item-wrapper");
  return { Tree: ({ item }: { item: never }) => createElement(TreeItemWrapper, { item, level: 0 }, "public") };
});

let root: Root;
let host: HTMLElement;
const file = new File(["x"], "logo.png");
const drag = (type: string, target: Element, files = [file]) => {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.assign(event, { dataTransfer: { types: ["Files"], items: [], files }, relatedTarget: null });
  return act(async () => void target.dispatchEvent(event));
};
const tree = () => host.querySelector('[data-testid="file-explorer"]')!;
const folder = () => host.querySelector("[data-explorer-entry]")!;

beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  upload.mockClear();
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  await act(async () => root.render(createElement(FileExplorer, { projectId: "project" as Id<"projects">, upload })));
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

it("marks the folder under the pointer, and clears both marks after a drop on it", async () => {
  await drag("dragenter", folder());
  await drag("dragover", folder());
  expect(tree().className).toContain("ring-inset");
  expect(folder().hasAttribute("data-drop-target")).toBe(true);

  await drag("drop", folder());
  expect(upload).toHaveBeenCalledExactlyOnceWith([{ path: "logo.png", file }], "folder");
  expect(tree().className).not.toContain("ring-inset");
  expect(folder().hasAttribute("data-drop-target")).toBe(false);
});

it("has one Upload files control: the file input is no tab stop", () => {
  expect(host.querySelectorAll('[aria-label="Upload files"]')).toHaveLength(1);
  expect(host.querySelector('input[type="file"]')!.className).toBe("hidden");
});

it("says so when a dropped folder holds no files", async () => {
  await drag("drop", tree(), []);
  expect(notify).toHaveBeenCalledWith("No files found in that folder");
});
