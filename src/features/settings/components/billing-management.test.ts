import { Children, isValidElement, type ReactElement, type ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

// Node has no DOM renderer: call the component itself, keeping its state across renders.
const hooks = vi.hoisted(() => {
  const slots: unknown[] = [];
  let cursor = 0;
  const slot = (initial: unknown) => {
    const index = cursor++;
    if (!(index in slots)) slots[index] = initial;
    return index;
  };
  return {
    effects: [] as (() => unknown)[],
    reset: () => { slots.length = 0; },
    start: () => { cursor = 0; },
    useState: (initial: unknown) => {
      const index = slot(initial);
      return [slots[index], (value: unknown) => { slots[index] = value; }];
    },
    useRef: (current: unknown) => slots[slot({ current })],
  };
});
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useState: hooks.useState,
  useRef: hooks.useRef,
  useEffect: (effect: () => unknown) => { hooks.effects.push(effect); },
}));

import { BillingManagement } from "./billing-management";

type Props = { children?: ReactNode; onClick?: () => void; disabled?: boolean; open?: boolean; role?: string };
type State = Parameters<typeof BillingManagement>[0]["state"];

const DATE = Date.UTC(2026, 11, 9, 12);
const renews: State = { hasBillingAccount: true, renewal: "renews", dateMs: DATE, pending: false, canCancel: true, canResume: false, ended: false };
const ends: State = { ...renews, renewal: "ends", canCancel: false, canResume: true };

const nodes = (node: ReactNode): ReactElement<Props>[] =>
  isValidElement<Props>(node) ? [node, ...Children.toArray(node.props.children).flatMap(nodes)] : [];
const text = (node: ReactNode): string =>
  isValidElement<Props>(node) ? Children.toArray(node.props.children).map(text).join("") : String(node ?? "");

const render = (state: State, proUntilMs: number | null = DATE) => {
  hooks.start();
  hooks.effects.length = 0;
  const view = BillingManagement({ state, proUntilMs });
  const all = nodes(view);
  return {
    text: text(view),
    // The confirmation's own button carries the same words, so the page's comes first.
    buttons: (label: string) => all.filter((node) => node.props.onClick && text(node) === label),
    dialogOpen: all.find((node) => typeof node.props.open === "boolean")?.props.open,
    status: text(all.find((node) => node.props.role === "status")),
  };
};

const assign = vi.fn();
const listeners = new Map<string, (event: { persisted: boolean }) => void>();
const respond = (status: number, body: unknown) => {
  const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(Response.json(body, { status }));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
};
/** Lets the pressed button's request finish. */
const settled = () => new Promise((resolve) => setTimeout(resolve, 20));

beforeEach(() => {
  hooks.reset();
  assign.mockReset();
  vi.stubGlobal("window", {
    location: { assign },
    addEventListener: (type: string, listener: (event: { persisted: boolean }) => void) => listeners.set(type, listener),
    removeEventListener: () => {},
  });
});
afterEach(() => { vi.unstubAllGlobals(); });

it("cancels only after the confirmation, which says what stays and that nothing is refunded", async () => {
  const fetchMock = respond(202, { status: "pending" });
  let view = render(renews);
  expect(view.text).toContain("Your subscription renews on Dec 9, 2026.");
  expect(view.dialogOpen).toBe(false);
  expect(view.text).toContain("You keep Pro until Dec 9, 2026");
  expect(view.text).toContain("doesn't refund");

  const [open, confirm] = view.buttons("Cancel subscription");
  open.props.onClick!();
  view = render(renews);
  expect(view.dialogOpen).toBe(true);
  expect(fetchMock).not.toHaveBeenCalled();

  confirm.props.onClick!();
  await settled();
  expect(fetchMock).toHaveBeenCalledExactlyOnceWith("/api/billing/cancel", expect.anything());
  // Accepted isn't done: only the live state says what changed.
  expect(render(renews).status).toBe("");
  view = render({ ...renews, pending: true, canCancel: false });
  expect(view.status).toContain("being confirmed");
  expect(view.text).toContain("renews on");
});

it("promises no Pro time to an account that has none to keep", () => {
  expect(render(renews, null).text).not.toContain("You keep Pro");
});

it("offers to continue only when the state allows it", async () => {
  expect(render(renews).buttons("Continue my subscription")).toEqual([]);
  expect(render({ ...ends, canResume: false }).buttons("Continue my subscription")).toEqual([]);
  const fetchMock = respond(200, { status: "confirmed" });
  const view = render(ends);
  expect(view.text).toContain("Your subscription ends on Dec 9, 2026.");
  view.buttons("Continue my subscription")[0].props.onClick!();
  await settled();
  expect(fetchMock).toHaveBeenCalledExactlyOnceWith("/api/billing/uncancel", expect.anything());
});

it("says why an ended subscription has no button, only while its paid access is kept", () => {
  const ended: State = { ...ends, canResume: false, ended: true };
  const reason = "It can't be continued, but you keep Pro and your credits until Dec 9, 2026, and can subscribe again after Dec 9, 2026.";
  const view = render(ended);
  expect(view.text).toContain(`Your subscription ends on Dec 9, 2026. ${reason}`);
  expect(view.buttons("Continue my subscription")).toEqual([]);
  // A refunded renewal: access ends before the subscription's own date.
  expect(render(ended, Date.UTC(2026, 10, 9, 12)).text).toContain("until Nov 9, 2026, and can subscribe again after Dec 9, 2026.");
  for (const other of [render(ended, null), render(ends), render({ ...ends, canResume: false }), render({ ...ended, renewal: "none", dateMs: null })]) {
    expect(other.text).not.toContain("can't be continued");
  }
});

it("shows a refusal and lets the user try again", async () => {
  respond(502, { code: "provider_refused" });
  render(ends).buttons("Continue my subscription")[0].props.onClick!();
  expect(render(ends).buttons("Continue my subscription")[0].props.disabled).toBe(true);
  await settled();
  const view = render(ends);
  expect(view.status).toContain("same as before");
  expect(view.buttons("Continue my subscription")[0].props.disabled).toBe(false);
});

it("opens the portal, and works again when the browser restores the page", async () => {
  respond(200, { url: "https://portal.test.invalid/s" });
  const view = render(renews);
  hooks.effects.forEach((effect) => effect());
  view.buttons("Manage billing")[0].props.onClick!();
  await settled();
  expect(assign).toHaveBeenCalledExactlyOnceWith("https://portal.test.invalid/s");
  expect(render(renews).buttons("Manage billing")[0].props.disabled).toBe(true);
  listeners.get("pageshow")!({ persisted: true });
  expect(render(renews).buttons("Manage billing")[0].props.disabled).toBe(false);
});

it("says so when the portal isn't available", async () => {
  respond(503, { code: "portal_unavailable" });
  render(renews).buttons("Manage billing")[0].props.onClick!();
  await settled();
  expect(render(renews).status).toContain("portal isn't available");
  expect(assign).not.toHaveBeenCalled();
});
