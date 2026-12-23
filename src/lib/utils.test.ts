import { describe, expect, it } from "vitest";

import { cn } from "./utils";

describe("cn", () => {
  it("lets a later shadow replace a theme shadow, and the reverse", () => {
    expect(cn("shadow-float", "shadow-none")).toBe("shadow-none");
    expect(cn("shadow-lg", "shadow-card")).toBe("shadow-card");
  });
});
