import { describe, expect, it } from "vitest";

import { BUILD_CHECK_UNFINISHED, BUILD_VERIFIED } from "./agent-steps";
import { FILES_ONLY_SCOPE, buildCheckScope, builtScope, scopeLines } from "./build-check-scope";

describe("buildCheckScope", () => {
  it("reads back every scope a check states", () => {
    for (const scope of [
      FILES_ONLY_SCOPE,
      builtScope({ installs: true, types: true, opened: "browser", hasEnvVars: false }),
      builtScope({ installs: false, types: false, opened: "answer", hasEnvVars: true }),
      builtScope({ installs: true, types: true, opened: null, hasEnvVars: false }),
    ]) {
      expect(buildCheckScope(`${BUILD_VERIFIED}\n${scopeLines(scope)}\nNote: more`)).toEqual(scope);
    }
  });

  it("claims nothing for a check that did not finish", () => {
    expect(buildCheckScope(`${BUILD_CHECK_UNFINISHED} (timeout).`)).toMatchObject({ checked: [], notChecked: expect.arrayContaining(["production build"]) });
  });

  it("finds none in older results, failures, or the project's own output", () => {
    for (const result of [
      undefined,
      "Build verified\nDependencies installed, and the type check and production build passed.",
      "Error: Build failed. Fix these errors, then call checkBuild again:\nsrc/App.tsx(1,1): error",
      `${BUILD_VERIFIED}\nDependencies installed.\nChecked: everything.\nNot checked: nothing.`,
    ]) expect(buildCheckScope(result)).toBeUndefined();
  });
});
