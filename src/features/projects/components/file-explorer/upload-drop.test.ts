import { describe, expect, it } from "vitest";

import { filesFromPicker } from "./upload-drop";

describe("filesFromPicker", () => {
  it("keeps each picked file under its own name", () => {
    const file = new File(["hi"], "notes.txt", { type: "text/plain" });
    expect(filesFromPicker([file])).toEqual([{ path: "notes.txt", file }]);
  });
});
