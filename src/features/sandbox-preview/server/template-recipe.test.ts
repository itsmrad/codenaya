import { createHash } from "node:crypto";

import { Template } from "e2b";
import { expect, it } from "vitest";

import { e2bTemplate, TEMPLATE_RECIPE_VERSION, TEMPLATE_RESOURCES } from "./template-recipe";

it("has a new version whenever what it builds changes", async () => {
  const recipe = JSON.stringify([TEMPLATE_RESOURCES, JSON.parse(await Template.toJSON(e2bTemplate(), false))]);
  // Changed the recipe or a starter's dependencies? Raise TEMPLATE_RECIPE_VERSION, then put both new values here.
  expect([TEMPLATE_RECIPE_VERSION, createHash("sha256").update(recipe).digest("hex")]).toEqual([
    1, "9c17a2245a0879fc234d839b0863259b7f26e62880e1f98fe41fc14eeb66a1d9",
  ]);
});
