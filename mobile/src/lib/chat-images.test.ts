import { describe, expect, it } from "vitest";

import { chatImageTypeFromBytes } from "./chat-image-type";

const bytes = (...values: number[]) => new Uint8Array(values);

describe("chatImageTypeFromBytes", () => {
  it("reads JPEG, PNG, GIF and WebP from the first bytes", () => {
    expect(chatImageTypeFromBytes(bytes(0xff, 0xd8, 0xff, 0xe0))).toBe("image/jpeg");
    expect(chatImageTypeFromBytes(bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a))).toBe("image/png");
    expect(chatImageTypeFromBytes(bytes(0x47, 0x49, 0x46, 0x38, 0x39, 0x61))).toBe("image/gif");
    expect(chatImageTypeFromBytes(bytes(0x47, 0x49, 0x46, 0x38, 0x37, 0x61))).toBe("image/gif");
    expect(
      chatImageTypeFromBytes(bytes(0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50)),
    ).toBe("image/webp");
  });

  it("does not treat a HEIC header as an allowed type", () => {
    // ....ftypheic
    expect(
      chatImageTypeFromBytes(bytes(0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x68, 0x65, 0x69, 0x63)),
    ).toBeUndefined();
  });

  it("returns nothing for a short or unknown sample", () => {
    expect(chatImageTypeFromBytes(bytes(0xff, 0xd8))).toBeUndefined();
    expect(chatImageTypeFromBytes(bytes(0x00, 0x01, 0x02, 0x03))).toBeUndefined();
  });
});
