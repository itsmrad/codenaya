import { describe, expect, it } from "vitest";

import { previewFrame } from "./preview-zoom";

const panel = { width: 600, height: 900 };

describe("previewFrame", () => {
  it("zooms a desktop preview out like a browser, and in without reflowing", () => {
    expect(previewFrame(panel, null, 0.5)).toEqual({ scale: 0.5, width: 1200, height: 1800 });
    expect(previewFrame(panel, null, 1.5)).toEqual({ scale: 1.5, width: 600, height: 600 });
  });

  it("keeps a device's width, giving a squeezed one its room back as it shrinks", () => {
    expect(previewFrame(panel, 375, 1.5).width).toBe(375);
    expect(previewFrame(panel, 375, 0.5).width).toBe(375);
    expect(previewFrame(panel, 768, 0.5).width).toBe(768);
  });

  it("fits the device's whole width, or a desktop width, without ever magnifying", () => {
    expect(previewFrame(panel, 768, "fit")).toEqual({ scale: 600 / 768, width: 768, height: 900 / (600 / 768) });
    expect(previewFrame(panel, null, "fit").width).toBe(1280);
    expect(previewFrame(panel, 375, "fit")).toEqual({ scale: 1, width: 375, height: 900 });
    expect(previewFrame({ width: 1600, height: 900 }, null, "fit")).toEqual({ scale: 1, width: 1600, height: 900 });
  });
});
