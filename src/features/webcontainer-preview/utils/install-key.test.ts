import { expect, it } from "vitest";

import { installKey } from "./install-key";

const pkg = (value: unknown) => [{ path: "package.json", content: JSON.stringify(value) }];

it("changes with the packages, not with the rest of package.json", () => {
  const key = installKey(pkg({ name: "a", dependencies: { react: "19" } }));
  expect(installKey(pkg({ name: "b", scripts: { dev: "vite" }, dependencies: { react: "19" } }))).toBe(key);
  expect(installKey(pkg({ dependencies: { react: "19", zod: "4" } }))).not.toBe(key);
  expect(installKey(pkg({ dependencies: { react: "19" }, devDependencies: { zod: "4" } }))).not.toBe(key);
});

it("changes when a static site gets a package.json", () => {
  const page = { path: "index.html", content: "<p>" };
  expect(installKey([page])).toBe("static");
  expect(installKey([page, ...pkg({})])).not.toBe("static");
});

it("is null while package.json can't be read", () => {
  expect(installKey([{ path: "package.json", content: '{ "dependencies": {' }])).toBeNull();
  expect(installKey([{ path: "package.json", content: "null" }])).toBeNull();
});
