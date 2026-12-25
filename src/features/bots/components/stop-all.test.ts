import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test, vi } from "vitest";

import { StopAll } from "./bots-view";

const harness = vi.hoisted(() => ({ confirm: undefined as (() => void) | undefined, stopAll: vi.fn() }));
vi.mock("../requests", () => ({ stopAllBotRuns: harness.stopAll, requestError: async () => "" }));
vi.mock("./bot-editor-dialog", () => ({ BotEditorDialog: () => null }));
vi.mock("./bot-row", () => ({ BotRow: () => null }));
vi.mock("./run-list", () => ({ RunList: () => null }));
vi.mock("../hooks/use-bots", () => ({}));
vi.mock("@/features/ai-providers/hooks/use-ai-providers", () => ({}));
// The dialog is a portal; show its contents and keep the confirm button's handler.
vi.mock("@/components/ui/alert-dialog", () => {
  const Show = ({ children }: { children: ReactNode }) => createElement("div", null, children);
  return {
    AlertDialog: Show, AlertDialogTrigger: Show, AlertDialogContent: Show, AlertDialogHeader: Show,
    AlertDialogFooter: Show, AlertDialogTitle: Show, AlertDialogDescription: Show, AlertDialogCancel: Show,
    AlertDialogAction: ({ children, onClick }: { children: ReactNode; onClick: () => void }) => {
      harness.confirm = onClick;
      return createElement("button", null, children);
    },
  };
});

test("Stop all says how many are running and stops only once confirmed", () => {
  const html = renderToStaticMarkup(createElement(StopAll, { running: 2 }));
  expect(html).toContain("2 bot runs going");
  expect(html).toContain("2 bot runs are going, across all your projects");
  expect(harness.stopAll).not.toHaveBeenCalled();
  harness.confirm?.();
  expect(harness.stopAll).toHaveBeenCalledOnce();
});
