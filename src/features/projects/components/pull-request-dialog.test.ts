import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test, vi } from "vitest";

vi.mock("@/components/ui/dialog", () => ({
  Dialog: ({ children }: { children: unknown }) => children,
  DialogContent: ({ children }: { children: unknown }) => children,
  DialogHeader: ({ children }: { children: unknown }) => children,
  DialogTitle: ({ children }: { children: unknown }) => children,
  DialogDescription: ({ children }: { children: unknown }) => children,
  DialogFooter: ({ children }: { children: unknown }) => children,
}));

import { PullRequestDialog } from "./pull-request-dialog";

const draft = { title: "Title", body: "Body", acknowledged: false };
const props = {
  draft,
  error: null,
  returnFocusRef: { current: null },
  onSubmit: () => {},
};

const dialogContent = (sending: boolean) => {
  const tree = PullRequestDialog({ ...props, sending, onClose: () => {} });
  return (tree.props as { children: ReactElement<{ showCloseButton?: boolean }> }).children;
};

test("while sending, closing the dialog does nothing and Cancel is disabled", () => {
  const onClose = vi.fn();
  const tree = PullRequestDialog({ ...props, sending: true, onClose });
  (tree.props as { onOpenChange: (open: boolean) => void }).onOpenChange(false);
  expect(onClose).not.toHaveBeenCalled();

  const html = renderToStaticMarkup(
    createElement(PullRequestDialog, { ...props, sending: true, onClose })
  );
  expect(html).toMatch(/<button[^>]*\sdisabled=""[^>]*>Cancel<\/button>/);
});

test("after a reply, closing the dialog works again", () => {
  const onClose = vi.fn();
  const tree = PullRequestDialog({ ...props, sending: false, onClose });
  (tree.props as { onOpenChange: (open: boolean) => void }).onOpenChange(false);
  expect(onClose).toHaveBeenCalledTimes(1);
});

test("the description field says an empty value uses the generated text", () => {
  const html = renderToStaticMarkup(
    createElement(PullRequestDialog, { ...props, sending: false, onClose: () => {} })
  );
  expect(html).toContain('aria-describedby="pull-request-body-hint"');
  expect(html).toContain('id="pull-request-body-hint"');
  expect(html).toContain("Leave empty to use the generated description");
});

test("the close button is hidden while sending", () => {
  expect(dialogContent(true).props.showCloseButton).toBe(false);
  expect(dialogContent(false).props.showCloseButton).toBe(true);
});
