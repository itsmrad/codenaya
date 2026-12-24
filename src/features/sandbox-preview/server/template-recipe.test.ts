import { createHash } from "node:crypto";

import { Template } from "e2b";
import { expect, it } from "vitest";

import { e2bTemplate, TEMPLATE_RECIPE_VERSION, TEMPLATE_RESOURCES } from "./template-recipe";

it("has a new version whenever what it builds changes", async () => {
  const recipe = JSON.stringify([TEMPLATE_RESOURCES, JSON.parse(await Template.toJSON(e2bTemplate(), false))]);
  // Changed the recipe or a starter's dependencies? Raise TEMPLATE_RECIPE_VERSION, then put both new values here.
  expect([TEMPLATE_RECIPE_VERSION, createHash("sha256").update(recipe).digest("hex")]).toEqual([
    3, "81771765e7a723a6b37ed5a10448d5a79ac299c9e1c782814a36c61bd8284427",
  ]);
});
