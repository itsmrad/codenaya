import { expect, test } from "vitest";

import { changedFields, emptyForm, toFields } from "./form";

const blank = emptyForm("bird", { modelId: "auto" });

test("a new bot is given nothing the owner did not tick", () => {
  expect(toFields(blank)).toMatchObject({ toolNames: [], skillKeys: [], connectionIds: [] });
});

test("only what changed is saved, so an old pick can't block a rename", () => {
  const saved = { ...blank, name: "Tidy", skillKeys: ["user:gone"], creditsPerRun: "5", creditsPerDay: "20" };
  expect(changedFields(saved, saved)).toEqual({});
  expect(changedFields(saved, { ...saved, name: " Tidier ", creditsPerDay: "30" })).toEqual({
    name: "Tidier",
    creditsPerDay: 30,
  });
  expect(changedFields(saved, { ...saved, model: { modelId: "other" } })).toEqual({ model: { modelId: "other" } });
});
