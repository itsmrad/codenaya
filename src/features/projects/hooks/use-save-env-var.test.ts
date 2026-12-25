import { ConvexError } from "convex/values";
import { expect, it } from "vitest";

import { saveErrorMessage } from "./use-save-env-var";

it("says why a public variable was refused", async () => {
  const refused = new ConvexError({ code: "LIMIT_EXCEEDED", message: "A project can have at most 100 variables." });
  expect(await saveErrorMessage(refused, "VITE_URL")).toBe("A project can have at most 100 variables.");
  expect(await saveErrorMessage(new Error("Server Error"), "VITE_URL")).toBe("Unable to save VITE_URL");
});
