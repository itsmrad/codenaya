import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  cancelRun,
  ESC_CONFIRM_MS,
  escapeToStop,
  OPEN_OVERLAY,
  pressToStop,
  shouldEscapeCancelRun,
  STOP_GRACE_MS,
} from "./run-cancel";

const kyPost = vi.hoisted(() => vi.fn());
vi.mock("ky", async (importOriginal) => ({ ...(await importOriginal<typeof import("ky")>()), default: { post: kyPost } }));

const esc = (init: Partial<KeyboardEvent> = {}) =>
  ({ key: "Escape", defaultPrevented: false, repeat: false, ...init }) as KeyboardEvent;
// Stands in for the document: holds an open overlay or doesn't.
const page = (overlayOpen: boolean) => ({
  querySelector: (selector: string) =>
    overlayOpen && selector === OPEN_OVERLAY ? ({} as Element) : null,
});

describe("shouldEscapeCancelRun", () => {
  it("cancels when nothing is open", () => {
    expect(shouldEscapeCancelRun(esc(), page(false))).toBe(true);
  });

  it("leaves the run alone when Esc closes an open overlay (#608)", () => {
    expect(shouldEscapeCancelRun(esc(), page(true))).toBe(false);
  });

  it("leaves the run alone when something else handled Esc, or the key is held", () => {
    expect(shouldEscapeCancelRun(esc({ defaultPrevented: true }), page(false))).toBe(false);
    expect(shouldEscapeCancelRun(esc({ repeat: true }), page(false))).toBe(false);
  });

  it("ignores other keys", () => {
    expect(shouldEscapeCancelRun(esc({ key: "Enter" }), page(false))).toBe(false);
  });
});

describe("escapeToStop", () => {
  it("asks for a second Esc before stopping (#608: one Esc stopped a first build)", () => {
    const press = escapeToStop();
    expect(press(esc(), 1_000, page(false))).toBe("confirm");
    expect(press(esc(), 1_000 + ESC_CONFIRM_MS - 1, page(false))).toBe("stop");
  });

  it("treats an Esc after the window as a new first press", () => {
    const press = escapeToStop();
    expect(press(esc(), 1_000, page(false))).toBe("confirm");
    expect(press(esc(), 1_000 + ESC_CONFIRM_MS, page(false))).toBe("confirm");
    expect(press(esc(), 1_000 + ESC_CONFIRM_MS + 500, page(false))).toBe("stop");
  });

  it("starts over after a stop", () => {
    const press = escapeToStop();
    press(esc(), 1_000, page(false));
    expect(press(esc(), 1_100, page(false))).toBe("stop");
    expect(press(esc(), 1_200, page(false))).toBe("confirm");
  });

  it("never counts a held key or an Esc that closes an overlay as the second press", () => {
    const press = escapeToStop();
    expect(press(esc(), 1_000, page(false))).toBe("confirm");
    expect(press(esc({ repeat: true }), 1_100, page(false))).toBeNull();
    expect(press(esc(), 1_200, page(true))).toBeNull();
    expect(press(esc({ defaultPrevented: true }), 1_300, page(false))).toBeNull();
    expect(press(esc(), 1_400, page(false))).toBe("stop");
  });

  it("never counts an Esc that closes an overlay as the first press", () => {
    const press = escapeToStop();
    expect(press(esc(), 1_000, page(true))).toBeNull();
    expect(press(esc(), 1_100, page(false))).toBe("confirm");
  });
});

describe("pressToStop", () => {
  const startedAt = 10_000;

  it("asks again right after the run starts: the second click of a double-click on Send", () => {
    expect(pressToStop(startedAt)(startedAt + 200)).toBe("confirm");
    expect(pressToStop(startedAt)(startedAt + STOP_GRACE_MS - 1)).toBe("confirm");
  });

  it("stops on the second press, however early, so a deliberate Stop always works", () => {
    const press = pressToStop(startedAt);
    expect(press(startedAt + 200)).toBe("confirm");
    expect(press(startedAt + 600)).toBe("stop");
  });

  it("stops on the first press after the grace period", () => {
    expect(pressToStop(startedAt)(startedAt + STOP_GRACE_MS)).toBe("stop");
  });
});

describe("cancelRun", () => {
  beforeEach(() => kyPost.mockReset().mockReturnValue({ json: async () => ({}) }));

  it.each(["button", "esc"] as const)("asks the server to cancel, naming the %s", async (source) => {
    await cancelRun("p1", source);
    expect(kyPost).toHaveBeenCalledWith("/api/messages/cancel", expect.objectContaining({ json: { projectId: "p1", source } }));
  });
});
