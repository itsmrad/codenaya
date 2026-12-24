/**
 * Loads the recipe the app shares (template-recipe.ts) for the sandbox image builds
 * (e2b/build-template.mts, blaxel/build-template.mts, daytona/build-snapshot.mts).
 */
import * as nodeModule from "node:module";

// The starter's own imports are extensionless, as the bundler resolves them;
// plain Node needs the .ts added. Typed here: @types/node predates
// registerHooks (Node 22.15+).
type Resolve = (specifier: string, context: object) => unknown;
const { registerHooks } = nodeModule as unknown as {
  registerHooks: (hooks: {
    resolve: (specifier: string, context: object, nextResolve: Resolve) => unknown;
  }) => void;
};
registerHooks({
  resolve(specifier, context, nextResolve) {
    try {
      return nextResolve(specifier, context);
    } catch (error) {
      if (/^\.\.?\//.test(specifier) && !/\.[cm]?[jt]s$/.test(specifier)) {
        return nextResolve(`${specifier}.ts`, context);
      }
      throw error;
    }
  },
});

// A computed specifier: Node runs the .ts file directly, and tsc doesn't
// reject the .ts extension (no allowImportingTsExtensions in tsconfig).
const recipe: typeof import("../src/features/sandbox-preview/server/template-recipe") = await import(
  new URL("../src/features/sandbox-preview/server/template-recipe.ts", import.meta.url).href
);
export const { BROWSER_INSTALL_COMMAND, STARTER_WARMUP_COMMANDS, TEMPLATE_RESOURCES, e2bTemplate } = recipe;
