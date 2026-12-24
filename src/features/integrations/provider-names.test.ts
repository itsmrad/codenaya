import { expect, it } from "vitest";

import { listProviders } from "./catalog";
import { providerName } from "./provider-names";

it("names every catalog provider as the catalog does, and nothing else", () => {
  for (const { id, displayName } of listProviders()) expect([id, providerName(id)]).toEqual([id, displayName]);
  expect(providerName("vercel")).toBeUndefined();
  expect(providerName("constructor")).toBeUndefined();
});
