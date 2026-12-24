import { afterEach, expect, it, vi } from "vitest";

import { areaOf } from "@/lib/drawn-area";

import { areaInFrame, pickArea } from "./preview-area";

const element = {
  tag: "button", id: "", classes: [], text: "Save", outerHTML: "<button>Save</button>", domPath: "button",
  siblingText: "", rect: { x: 0, y: 0, width: 10, height: 10 },
};
const area = { x: 1, y: 2, width: 3, height: 4 };
/** A preview page that answers with `answer`, or never when it is undefined. */
const page = (answer?: unknown) => {
  const postMessage = vi.fn((_data: unknown, _origin: string, [port]: MessagePort[]) => {
    if (answer !== undefined) port.postMessage(answer);
  });
  return { postMessage, frame: { postMessage } as unknown as Window };
};

afterEach(() => vi.useRealTimers());

it("boxes a drawn line, and takes a shaky click as one spot", () => {
  expect(areaOf([{ x: 10, y: 50 }, { x: 60, y: 20 }, { x: 30, y: 90 }])).toEqual({ x: 10, y: 20, width: 50, height: 70 });
  expect(areaOf([{ x: 10, y: 10 }, { x: 13, y: 12 }])).toEqual({ x: 10, y: 10, width: 0, height: 0 });
  // A straight line is no click.
  expect(areaOf([{ x: 10, y: 10 }, { x: 10, y: 80 }])).toMatchObject({ width: 0, height: 70 });
});

it("measures the area as the page does, at any zoom", () => {
  const frame = { offsetWidth: 1000, clientLeft: 0, getBoundingClientRect: () => ({ left: 100, top: 50, width: 500 }) as DOMRect };
  expect(areaInFrame({ x: 150, y: 100, width: 50, height: 20 }, frame)).toEqual({ x: 100, y: 100, width: 100, height: 40 });
});

it("asks only the preview's own origin, and returns its element", async () => {
  const { frame, postMessage } = page(element);
  await expect(pickArea(frame, "https://4000-a.example/x", area)).resolves.toEqual(element);
  expect(postMessage).toHaveBeenCalledWith(expect.objectContaining({ kind: "area:pick", area }), "https://4000-a.example", [expect.anything()]);
});

it("is null for an empty or odd answer, no answer, and no origin", async () => {
  await expect(pickArea(page(null).frame, "https://a.example", area)).resolves.toBeNull();
  await expect(pickArea(page({ tag: 1 }).frame, "https://a.example", area)).resolves.toBeNull();
  await expect(pickArea(page(element).frame, "about:blank", area)).resolves.toBeNull();
  vi.useFakeTimers();
  const silent = pickArea(page().frame, "https://a.example", area);
  await vi.advanceTimersByTimeAsync(2_000);
  await expect(silent).resolves.toBeNull();
});
