// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { MAX_CHAT_IMAGE_BYTES } from "./chat-images";
import { CHAT_IMAGE_ACCEPT, jpegNeedsRedraw, prepareChatImage, refusedImagesMessage } from "./prepare-chat-image";

const TOO_BIG = MAX_CHAT_IMAGE_BYTES + 1;
const picture = (name: string, type: string, size = 10) => new File([new Uint8Array(size)], name, { type });
/** A JPEG up to its pixels, with one block of the given kind and content. */
const jpeg = (marker: number, content = "") =>
  new Uint8Array([
    0xff, 0xd8,
    0xff, 0xe0, 0, 4, 1, 1,
    0xff, marker, 0, content.length + 2, ...new TextEncoder().encode(content),
    0xff, 0xda, 0, 2,
  ]);

// happy-dom decodes nothing: these stand in for the browser's decoder and canvas.
const close = vi.fn();
const drawn: { size: number[]; calls: string[] } = { size: [], calls: [] };
let written: Blob | null;
beforeEach(() => {
  close.mockClear();
  drawn.calls = [];
  written = new Blob(["pixels"], { type: "image/jpeg" });
  vi.stubGlobal("createImageBitmap", vi.fn(async () => ({ width: 3000, height: 4000, close })));
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
    fillRect: () => drawn.calls.push("fill"),
    drawImage: () => drawn.calls.push("draw"),
  } as never);
  vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation(function (this: HTMLCanvasElement, done) {
    drawn.size = [this.width, this.height];
    done(written);
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("prepareChatImage", () => {
  it.each(["image/png", "image/webp", "image/gif"])("leaves a small %s as it is", (type) => {
    expect(prepareChatImage(picture("logo", type))).toBeNull();
    expect(prepareChatImage(picture("logo", type, MAX_CHAT_IMAGE_BYTES))).toBeNull();
  });

  it.each([
    picture("IMG_1.HEIC", "image/heic"),
    picture("IMG_1.HEIC", ""),
    picture("IMG_1.heif", "application/octet-stream"),
    picture("photo", "image/avif"),
    picture("screen.png", "image/png", TOO_BIG),
    picture("photo.jpg", "image/jpeg", TOO_BIG),
  ])("turns $name ($type) into a smaller JPEG", async (file) => {
    const made = await prepareChatImage(file)!();
    expect([made.name, made.type, await made.text()]).toEqual([file.name, "image/jpeg", "pixels"]);
    expect(drawn.size).toEqual([1536, 2048]);
    // White first, or clear parts turn black.
    expect(drawn.calls).toEqual(["fill", "draw"]);
    expect(close).toHaveBeenCalledOnce();
  });

  it("does not enlarge a small one", async () => {
    vi.stubGlobal("createImageBitmap", async () => ({ width: 300, height: 200, close }));
    await prepareChatImage(picture("a.avif", "image/avif"))!();
    expect(drawn.size).toEqual([300, 200]);
  });

  it("redraws a JPEG with camera data and passes on one without", async () => {
    const photo = new File([jpeg(0xe1, "Exif\0\0GPS")], "photo.jpg", { type: "image/jpeg" });
    expect(await (await prepareChatImage(photo)!()).text()).toBe("pixels");
    const plain = new File([jpeg(0xdb)], "plain.jpg", { type: "image/jpeg" });
    expect(await prepareChatImage(plain)!()).toBe(plain);
  });

  it("refuses what the browser can't decode", async () => {
    vi.stubGlobal("createImageBitmap", async () => Promise.reject(new Error("unsupported")));
    await expect(prepareChatImage(picture("a.heic", ""))!()).rejects.toThrow();
  });

  it("refuses a result the server would refuse, and still frees the bitmap", async () => {
    const results = [null, new Blob(["x"], { type: "image/bmp" }), new Blob([new Uint8Array(TOO_BIG)], { type: "image/jpeg" })];
    for (written of results) await expect(prepareChatImage(picture("a.heic", ""))!()).rejects.toThrow();
    expect(close).toHaveBeenCalledTimes(results.length);
  });
});

it("finds camera data in any JPEG, and doubts what it can't follow", () => {
  expect(jpegNeedsRedraw(jpeg(0xdb))).toBe(false);
  expect(jpegNeedsRedraw(jpeg(0xe1, "http://ns.adobe.com/xap/1.0/"))).toBe(true);
  expect(jpegNeedsRedraw(jpeg(0xed, "Photoshop 3.0"))).toBe(true);
  expect(jpegNeedsRedraw(new Uint8Array([0xff, 0xd8, 0xff, 0xff, ...jpeg(0xe1, "Exif").slice(3)]))).toBe(true);
  expect(jpegNeedsRedraw(new TextEncoder().encode("....ftypheic"))).toBe(true);
  expect(jpegNeedsRedraw(new Uint8Array([0xff, 0xd8, 0, 0, 0, 0]))).toBe(true);
  expect(jpegNeedsRedraw(new Uint8Array())).toBe(true);
});

it("names the refused file and says what to do", () => {
  expect(refusedImagesMessage("prepare", [{ name: "IMG_1.HEIC", type: "" }])).toBe(
    "This browser can't read “IMG_1.HEIC”. Save it as JPEG and attach it again, or open Codenaya in Safari.",
  );
  expect(refusedImagesMessage("prepare", [{ name: "big.png", type: "image/png" }])).not.toContain("Safari");
  expect(refusedImagesMessage("accept", [{ name: "a.pdf", type: "" }, { name: "b.txt", type: "" }])).toContain("“a.pdf”, “b.txt”");
});

it("asks the picker for named types only, so iPhones keep converting photos themselves", () => {
  expect(CHAT_IMAGE_ACCEPT.split(",")).toEqual(expect.arrayContaining(["image/png", "image/heic", ".heic", ".avif"]));
  expect(CHAT_IMAGE_ACCEPT).not.toContain("*");
});
