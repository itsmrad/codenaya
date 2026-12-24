import { type ReactNode, createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";

import type { DesignKitName } from "../design-kits";
import { KIT_NAMES } from "../design-kits/names";
import { StyleButton } from "./style-button";
import { StyleGallery } from "./style-gallery";

type GroupProps = {
  onValueChange: (value: string) => void;
  onKeyDownCapture: (event: { key: string; target: unknown }) => void;
  onKeyUp: () => void;
};
type ItemProps = { value: string; onClick: () => void; children: ReactNode };
const seen = vi.hoisted(() => ({ group: undefined as unknown, items: [] as unknown[] }));

// A portal renders nothing on the server.
vi.mock("@/components/ui/dialog", () => ({
  Dialog: ({ children }: { children: ReactNode }) => children,
  DialogClose: ({ children }: { children: ReactNode }) => children,
  DialogContent: ({ children }: { children: ReactNode }) => children,
  DialogTitle: "h2",
}));
vi.mock("@/components/ui/radio-group", async (original) => {
  const { RadioGroup } = await original<typeof import("@/components/ui/radio-group")>();
  return { RadioGroup: (props: object) => { seen.group = props; return createElement(RadioGroup, props); } };
});
vi.mock("@radix-ui/react-radio-group", async (original) => {
  const radix = await original<typeof import("@radix-ui/react-radio-group")>();
  return { ...radix, Item: (props: ItemProps) => { seen.items.push(props); return createElement(radix.Item, props); } };
});

const onPick = vi.fn();
const onClose = vi.fn();
const open = (words = "", value?: DesignKitName) => {
  seen.items = [];
  const html = renderToStaticMarkup(createElement(StyleGallery, { words, value, onPick, onClose }));
  const group = seen.group as GroupProps;
  const items = seen.items as ItemProps[];
  return { html, group, items, item: (name: string) => items.find(({ value: own }) => own === name)! };
};
beforeEach(() => vi.clearAllMocks());

it("offers our own choice first and then every named kit, the fitting ones in front", () => {
  const { html, items } = open("a pixel art to-do list");
  expect(items.map(({ value }) => value).slice(0, 2)).toEqual(["any", "arcade"]);
  expect(items).toHaveLength(Object.keys(KIT_NAMES).length + 1);
  expect(html).toMatch(/role="radiogroup"[^>]*aria-label="Style"|aria-label="Style"[^>]*role="radiogroup"/);
  // Nothing loads before it is near the screen, and nothing jumps when it does.
  for (const image of html.match(/<img[^>]*>/g)!) expect(image).toMatch(/width="640" height="400" loading="lazy"/);
});

it("marks the picked kit, or our own choice", () => {
  const checked = (html: string) => html.match(/aria-checked="true"[^>]*value="([\w-]+)"/g)?.map((tag) => tag.match(/value="([\w-]+)"/)![1]);
  expect(checked(open().html)).toEqual(["any"]);
  expect(checked(open("", "arcade").html)).toEqual(["arcade"]);
});

it("picks and closes on a click, and clears the pick with our own choice", () => {
  const { group, item } = open();
  item("arcade").onClick();
  group.onValueChange("arcade");
  expect(onPick).toHaveBeenLastCalledWith("arcade");
  expect(onClose).toHaveBeenCalledTimes(1);
  group.onValueChange("any");
  expect(onPick).toHaveBeenLastCalledWith(undefined);
});

it("stays open while arrow keys move the choice, and closes on Enter", () => {
  const { group, item } = open();
  const target = { getAttribute: () => "arcade" };
  group.onKeyDownCapture({ key: "ArrowRight", target });
  item("arcade").onClick(); // The radio clicks itself when an arrow key brings the focus.
  expect(onClose).not.toHaveBeenCalled();
  group.onKeyUp();
  group.onKeyDownCapture({ key: "Enter", target });
  expect(onPick).toHaveBeenLastCalledWith("arcade");
  expect(onClose).toHaveBeenCalledTimes(1);
});

it("shows Style on the button until one is picked, then its picture and name", () => {
  const button = (value?: DesignKitName, disabled?: boolean) =>
    renderToStaticMarkup(createElement(StyleButton, { value, disabled, words: "", onValueChange: vi.fn() }));
  expect(button()).toContain('aria-label="Style"');
  expect(button()).toContain('aria-expanded="false"');
  expect(button()).not.toContain("<img");
  expect(button("bright-shop")).toContain('aria-label="Style: Bright shop"');
  expect(button("bright-shop")).toContain('src="/design-kits/bright-shop.webp"');
  expect(button("bright-shop")).toContain(">Bright shop</span>");
  expect(button("bright-shop", true)).toContain("disabled");
});
