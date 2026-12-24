import { createHash } from "node:crypto";

import { Template } from "e2b";
import { expect, it } from "vitest";

import { e2bTemplate, TEMPLATE_RECIPE_VERSION, TEMPLATE_RESOURCES } from "./template-recipe";

it("has a new version whenever what it builds changes", async () => {
  const recipe = JSON.stringify([TEMPLATE_RESOURCES, JSON.parse(await Template.toJSON(e2bTemplate(), false))]);
  // Changed the recipe or a starter's dependencies? Raise TEMPLATE_RECIPE_VERSION, then put both new values here.
  expect([TEMPLATE_RECIPE_VERSION, createHash("sha256").update(recipe).digest("hex")]).toEqual([
    2, "3b4ba4eb8fe98424644c09cdc94c17af1f009aab19f30d174fd96103ed72b63b",
  ]);
});
