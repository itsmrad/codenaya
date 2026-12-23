import { type ComponentProps, createElement, isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { Button } from "@/components/ui/button";
import { envCatalog, resolveCatalogModel } from "@/features/ai-providers/platform";

import { PLANS } from "../plans";
import { FreeLimitsNote } from "./free-limits-note";
import { PlanLimitsProvider } from "./plan-limits";

type Summary = { plan: "free" | "pro"; platformAllowed: boolean };
const harness = vi.hoisted(() => ({
  summary: undefined as unknown,
  asked: [] as boolean[],
  limited: undefined as boolean | undefined,
  setState: vi.fn(),
}));

vi.mock("react", async (original) => {
  const actual = await original<typeof import("react")>();
  return {
    ...actual,
    useState: (initial: unknown) => [typeof initial === "function" ? initial() : initial, harness.setState],
    // `limited` stands in for the context when the note is called outside React.
    useContext: (context: never) => harness.limited ?? actual.useContext(context),
  };
});
vi.mock("next/link", () => ({
  default: ({ href, children }: { href: string; children: ReactNode }) => createElement("a", { href }, children),
}));
vi.mock("../hooks/use-billing-summary", () => ({
  useBillingSummary: (active: boolean) => {
    harness.asked.push(active);
    return active ? harness.summary : undefined;
  },
}));
vi.mock("@/features/ai-providers/hooks/use-ai-providers", () => ({
  usePlatformModelsOrCatalog: () => envCatalog("openrouter"),
}));

const render = (restrictFree: boolean, summary?: Summary) => {
  harness.summary = summary;
  const props = { restrictFree } as ComponentProps<typeof PlanLimitsProvider>;
  return renderToStaticMarkup(createElement(PlanLimitsProvider, props, createElement(FreeLimitsNote)));
};

const storage = { getItem: vi.fn<() => string | null>(), setItem: vi.fn() };
beforeEach(() => {
  vi.clearAllMocks();
  harness.asked = [];
  harness.limited = undefined;
  storage.getItem.mockReturnValue(null);
  storage.setItem.mockReturnValue(undefined);
  vi.stubGlobal("localStorage", storage);
});
afterEach(() => vi.unstubAllGlobals());

const free: Summary = { plan: "free", platformAllowed: true };

it("tells a Free user the plan's model and credits, from the plan numbers", () => {
  const html = render(true, free);
  expect(html).toContain(resolveCatalogModel(envCatalog("openrouter"), undefined).name);
  expect(html).toContain(`${PLANS.free.monthlyCredits} credits a month`);
  expect(html).toContain('href="/settings/billing"');
});

it("also limits a held Free user, as the server does", () => {
  expect(render(true, { plan: "free", platformAllowed: false })).toContain("credits a month");
});

it("shows nothing, and restricts nothing, to Pro or while the plan loads", () => {
  expect(render(true, { plan: "pro", platformAllowed: true })).toBe("");
  expect(render(true, undefined)).toBe("");
});

it("reads no plan and shows nothing with the switch off", () => {
  expect(render(false, free)).toBe("");
  expect(harness.asked).toEqual([false]);
});

it("stays hidden once dismissed, and shows when storage can't be read", () => {
  storage.getItem.mockReturnValue("1");
  expect(render(true, free)).toBe("");
  storage.getItem.mockImplementation(() => {
    throw new Error("blocked");
  });
  expect(render(true, free)).toContain("credits a month");
});

/** The first Button in an element tree, without rendering it. */
function findButton(node: ReactNode): ReactElement<{ onClick: () => void }> | undefined {
  if (Array.isArray(node)) return node.map(findButton).find(Boolean);
  if (!isValidElement<{ children?: ReactNode }>(node)) return undefined;
  if (node.type === Button) return node as unknown as ReactElement<{ onClick: () => void }>;
  return findButton(node.props.children);
}

it.each([false, true])("dismisses for good, or for now when storage is blocked: %s", (blocked) => {
  if (blocked) {
    storage.setItem.mockImplementation(() => {
      throw new Error("blocked");
    });
  }
  harness.limited = true;
  const note = FreeLimitsNote() as ReactElement<object>;
  const tree = (note.type as (props: object) => ReactNode)(note.props);
  findButton(tree)!.props.onClick();
  expect(harness.setState).toHaveBeenCalledWith(true);
  expect(storage.setItem).toHaveBeenCalledWith("codenaya:freeLimitsDismissed", "1");
});
