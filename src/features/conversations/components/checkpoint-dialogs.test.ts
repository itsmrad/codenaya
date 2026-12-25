import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";

import type { Checkpoint } from "../hooks/use-checkpoints";
import { CheckpointHistoryDialog, RestoreCheckpointDialog } from "./checkpoint-dialogs";
import { versionSteps } from "./version-pictures";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
const useRestoreInfo = vi.hoisted(() => vi.fn());
const files = vi.hoisted(() => ({ changes: [] as { path: string; status: string }[], edited: [] as string[] }));
const useVersionPictures = vi.hoisted(() => vi.fn());
vi.mock("../hooks/use-checkpoints", () => ({
  useForkFromCheckpoint: () => vi.fn(), useRestoreCheckpoint: () => vi.fn(), useRunChanges: () => files.changes, useManualEdits: () => files.edited, useRestoreInfo, useVersionPictures,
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
  projectId: "project" as never, checkpoints, open: true, onOpenChange: () => {}, onRestore: () => {}, disabled: false,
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

beforeEach(() => {
  useRestoreInfo.mockReset();
  files.changes = [];
  files.edited = [];
  useVersionPictures.mockReset().mockReturnValue({ now: null, versions: [] });
});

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

const saved = (id: string, label: string, messageId?: string) =>
  ({ _id: id, _creationTime: 0, label, fileCount: 1, ...(messageId && { messageId }) }) as Checkpoint;
const picture = (url: string) => ({ url: `https://files.test/${url}`, takenAt: 0 });

it("starts the slider at now, and shows the picture of now", () => {
  useVersionPictures.mockReturnValue({ now: picture("new"), versions: [{ checkpointId: "a", ...picture("old") }] });
  const html = render([saved("b", "Add a map", "m2"), saved("a", "Add prices", "m1")]);
  expect(html).toMatch(/<input type="range" min="0" max="2" aria-label="Version" aria-valuetext="Now\. Picture from [^"]+"[^>]*value="2"/);
  expect(html).toMatch(/<img src="https:\/\/files\.test\/new"/);
  expect(html).toContain('<button type="button" aria-pressed="false" title="Add prices"');
});

it("looks as before when there are fewer than two different pictures, or they failed to load", () => {
  const checkpoints = [saved("b", "Add a map", "m2"), saved("a", "Add prices", "m1")];
  const without = render(checkpoints);
  expect(without).not.toMatch(/type="range"|<img|aria-pressed/);
  useVersionPictures.mockReturnValue({ now: picture("one"), versions: [{ checkpointId: "a", ...picture("one") }] });
  expect(render(checkpoints)).toBe(without);
  useVersionPictures.mockReturnValue(new Error("offline"));
  expect(render(checkpoints)).toBe(without);
});

it("names each version by what came after it, and says when its picture is not new", () => {
  const checkpoints = [saved("d", "Before restore"), saved("c", "Add a map", "m3"), saved("b", "Add prices", "m2"), saved("a", "A shop", "m1")];
  const steps = versionSteps(checkpoints, {
    now: picture("second"),
    versions: [["d", "second"], ["c", "first"], ["b", "first"]].map(([id, url]) => ({ checkpointId: id as Checkpoint["_id"], ...picture(url) })),
  })!;
  expect(steps.map(({ title }) => title)).toEqual(["Before: A shop", "Before: Add prices", "Before: Add a map", "Before restore", "Now"]);
  expect(steps.map(({ note }) => note.split(/ (?:from|since) /)[0])).toEqual([
    "No picture of this version", "Picture", "No new picture", "Picture", "No new picture",
  ]);
});
