// Run the harness's TypeScript (and the app/e2e modules it reuses) on Node.
// Native type stripping keeps `import { Doc }` from .d.ts-only Convex codegen,
// so transpile with the repo's TypeScript, which elides type-only imports.
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { fileURLToPath } from "node:url";
import ts from "typescript";

registerHooks({
  resolve(name, context, nextResolve) {
    const specifier = name.startsWith("@/") ? new URL(`../../src/${name.slice(2)}`, import.meta.url).href : name;
    try {
      return nextResolve(specifier, context);
    } catch (error) {
      if (!["ERR_MODULE_NOT_FOUND", "ERR_UNSUPPORTED_DIR_IMPORT"].includes(error.code) || !/^(?:\.|file:)/.test(specifier)) throw error;
      for (const end of [".js", ".ts"]) try { return nextResolve(specifier + end, context); } catch {}
      return nextResolve(`${specifier}/index.ts`, context);
    }
  },
  load(url, context, nextLoad) {
    // Bundlers take JSON without the import attribute that Node asks for.
    if (url.endsWith(".json") && !url.includes("/node_modules/")) {
      return { format: "module", source: `export default ${readFileSync(fileURLToPath(url), "utf8")}`, shortCircuit: true };
    }
    if (!url.endsWith(".ts") || url.includes("/node_modules/")) return nextLoad(url, context);
    const { outputText } = ts.transpileModule(readFileSync(fileURLToPath(url), "utf8"), {
      compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
      fileName: fileURLToPath(url),
    });
    return { format: "module", source: outputText, shortCircuit: true };
  },
});
