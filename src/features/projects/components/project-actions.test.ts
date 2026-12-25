// @vitest-environment happy-dom
import { act, createElement, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { ConvexError } from "convex/values";
import { expect, it, vi } from "vitest";

import { ProjectActionsMenu } from "./project-actions";

const { duplicate, error } = vi.hoisted(() => ({ duplicate: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast: { loading: () => "id", success: vi.fn(), error } }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("../hooks/use-projects", () => ({
  useDuplicateProject: () => duplicate,
  useArchiveProject: () => vi.fn(),
  useUnarchiveProject: () => vi.fn(),
  useRemoveProject: () => vi.fn(),
  useRenameProject: () => vi.fn(),
}));
// The menu drawn open, its items as buttons.
vi.mock("@/components/ui/dropdown-menu", () => {
  const Plain = ({ children }: { children: ReactNode }) => createElement("div", null, children);
  return {
    DropdownMenu: Plain,
    DropdownMenuContent: Plain,
    DropdownMenuTrigger: Plain,
    DropdownMenuSeparator: () => null,
    DropdownMenuItem: ({ children, onSelect }: { children: ReactNode; onSelect?: () => void }) =>
      createElement("button", { onClick: onSelect }, children),
  };
});

it("says why a project could not be duplicated", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  duplicate.mockRejectedValue(new ConvexError({ code: "LIMIT_EXCEEDED", message: "Try again later." }));
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const project = { _id: "p1", name: "Shop" } as never;
  await act(async () =>
    root.render(createElement(ProjectActionsMenu, { project, trigger: null, onRename: vi.fn(), onDelete: vi.fn() })),
  );
  await act(async () => [...host.querySelectorAll("button")].find((b) => b.textContent === "Duplicate")!.click());
  expect(error).toHaveBeenCalledWith("Couldn't duplicate the project", { id: "id", description: "Try again later." });
  await act(async () => root.unmount());
});
