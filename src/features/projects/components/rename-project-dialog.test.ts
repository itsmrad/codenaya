// @vitest-environment happy-dom
import { act, createElement, useState } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";

import { ProjectActionsMenu, RenameProjectDialog } from "./project-actions";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("../hooks/use-projects", () => ({
  useDuplicateProject: () => vi.fn(),
  useArchiveProject: () => vi.fn(),
  useUnarchiveProject: () => vi.fn(),
  useRemoveProject: () => vi.fn(),
  useRenameProject: () => vi.fn(),
}));

const project = { _id: "p1", name: "Shop" } as never;
const Card = () => {
  const [open, setOpen] = useState(false);
  return createElement("div", null,
    createElement(ProjectActionsMenu, {
      project, trigger: createElement("button", { id: "actions" }), onRename: () => setOpen(true), onDelete: vi.fn(),
    }),
    createElement(RenameProjectDialog, { project, open, onOpenChange: setOpen }));
};

it("starts in the name, all of it selected, when opened from the menu", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () => root.render(createElement(Card)));
  const press = (node: Element, key: string) =>
    act(async () => void node.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })));
  await press(document.getElementById("actions")!, "Enter");
  await press([...document.querySelectorAll("[role=menuitem]")].find((item) => item.textContent === "Rename")!, "Enter");

  const name = document.querySelector<HTMLInputElement>("#rename-project")!;
  expect(document.activeElement).toBe(name);
  expect([name.selectionStart, name.selectionEnd]).toEqual([0, 4]);
  await act(async () => root.unmount());
});
