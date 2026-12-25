import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";

import type { Checkpoint } from "../hooks/use-checkpoints";
import { CheckpointHistoryDialog, RestoreCheckpointDialog } from "./checkpoint-dialogs";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
const useRestoreInfo = vi.hoisted(() => vi.fn());
const files = vi.hoisted(() => ({ changes: [] as { path: string; status: string }[], edited: [] as string[] }));
vi.mock("../hooks/use-checkpoints", () => ({
  useForkFromCheckpoint: () => vi.fn(), useRestoreCheckpoint: () => vi.fn(), useRunChanges: () => files.changes, useManualEdits: () => files.edited, useRestoreInfo,
}));
vi.mock("@/components/ui/alert-dialog", () => {
  const wrapper = ({ children }: { children: ReactNode }) => createElement("div", null, children);
  return {
    AlertDialog: wrapper, AlertDialogContent: wrapper, AlertDialogHeader: wrapper, AlertDialogTitle: wrapper,
    AlertDialogDescription: wrapper, AlertDialogFooter: wrapper, AlertDialogCancel: wrapper,
    AlertDialogAction: ({ children, disabled }: { children: ReactNode; disabled?: boolean }) => createElement("button", { disabled }, children),
  };
});

// Render the body in Node without Radix's browser portal.
vi.mock("@/components/ui/dialog", () => {
  const wrapper = ({ children }: { children: ReactNode }) => createElement("div", null, children);
  return { Dialog: wrapper, DialogContent: wrapper, DialogHeader: wrapper, DialogTitle: wrapper, DialogDescription: wrapper };
});

const render = (checkpoints?: Checkpoint[]) => renderToStaticMarkup(createElement(CheckpointHistoryDialog, {
  checkpoints, open: true, onOpenChange: () => {}, onRestore: () => {}, disabled: false,
}));

it("announces loading instead of an empty list while history is unresolved", () => {
  const html = render();
  expect(html).toMatch(/role="status"[^>]*>Loading version history…</);
  expect(html).not.toContain("No checkpoints yet.");
  expect(html).not.toContain("<ul");
});

it("shows the empty state only after history resolves", () => {
  const html = render([]);
  expect(html).toContain("No checkpoints yet.");
  expect(html).not.toContain("Loading version history…");
});

it("shows resolved checkpoints without the loading or empty state", () => {
  const html = render([{
    _id: "checkpoint" as Checkpoint["_id"], _creationTime: 0,
    label: "Before edit", fileCount: 1,
  } as Checkpoint]);
  expect(html).toContain("<ul");
  expect(html).toContain("Before edit");
  expect(html).toContain("1 file");
  expect(html).toContain("Fork from here");
  expect(html).not.toContain("Loading version history…");
  expect(html).not.toContain("No checkpoints yet.");
});

it("gives a checkpoint's name its own line on a phone", () => {
  const html = render([{ _id: "checkpoint" as Checkpoint["_id"], _creationTime: 0, label: "Before edit", fileCount: 1 } as Checkpoint]);
  expect(html).toMatch(/<li class="flex flex-wrap[^>]*><div class="[^"]*max-sm:basis-full/);
});

const renderRestore = () => renderToStaticMarkup(createElement(RestoreCheckpointDialog, {
  checkpoint: { _id: "checkpoint" as Checkpoint["_id"], _creationTime: 0, label: "Before edit", fileCount: 1 } as Checkpoint,
  onOpenChange: () => {},
}));
const API = { repo: "octocat/api", path: "api", sendsTo: "octocat/site" };

beforeEach(() => { useRestoreInfo.mockReset(); files.changes = []; files.edited = []; });

it("shows how the app looked before a restore", () => {
  useRestoreInfo.mockReturnValue({ picture: { url: "https://files.test/1", takenAt: 0 }, oldRepository: null });
  const html = renderRestore();
  expect(html).toMatch(/<img[^>]*src="https:\/\/files\.test\/1"[^>]*alt="[^"]+"|<img[^>]*alt="[^"]+"[^>]*src="https:\/\/files\.test\/1"/);
  expect(html).not.toContain("no longer connected");
});

it("warns where the files of a removed second repository go", () => {
  useRestoreInfo.mockReturnValue({ picture: null, oldRepository: API });
  expect(renderRestore()).toContain("Your next push sends them to octocat/site.");
  useRestoreInfo.mockReturnValue({ picture: null, oldRepository: { ...API, sendsTo: null } });
  const html = renderRestore();
  expect(html).toContain("no longer connected");
  expect(html).not.toContain("Your next push");
});

it("can't be confirmed before the warning had its chance, but can when it failed to load", () => {
  useRestoreInfo.mockReturnValue(undefined);
  expect(renderRestore()).toMatch(/<button disabled="">Restore</);
  useRestoreInfo.mockReturnValue(new Error("offline"));
  expect(renderRestore()).toContain("<button>Restore<");
});

it("marks the files that lose the user's own edits, and lists them first", () => {
  files.changes = [{ path: "a.ts", status: "modified" }, { path: "b.ts", status: "modified" }, { path: "c.ts", status: "added" }];
  expect(renderRestore()).not.toContain("Loses your edits");
  files.edited = ["b.ts", "same-as-before.ts"];
  const html = renderRestore();
  expect(html.match(/Loses your edits/g)).toHaveLength(1);
  expect(html).toMatch(/>b\.ts<\/span><span[^>]*>Loses your edits<.*>a\.ts</);
  expect(html).not.toContain("same-as-before.ts");
});
