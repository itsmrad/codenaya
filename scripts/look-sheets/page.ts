import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { compile } from "@tailwindcss/node";
import { Scanner } from "@tailwindcss/oxide";
import { build } from "esbuild";
import * as lucide from "lucide-react";

import { designKitSection, type Look } from "../../src/features/conversations/design-kits";
import { VITE_REACT_STARTER } from "../../src/features/conversations/inngest/vite-starter";

const here = import.meta.dirname;
const repo = resolve(here, "../..");
const demoOf = (kit: string) => join(here, "demos", `${kit}.txt`);
/** Kits that have a page to show them on. */
export const hasDemo = (kit: string) => existsSync(demoOf(kit));

const app = mkdtempSync(join(tmpdir(), "look-sheets-"));
for (const { path, content } of VITE_REACT_STARTER) {
  if (!path.startsWith("src/")) continue;
  mkdirSync(dirname(join(app, path)), { recursive: true });
  writeFileSync(join(app, path), content);
}
const starterCss = readFileSync(join(app, "src/index.css"), "utf8");
const ui = VITE_REACT_STARTER.filter(({ path }) => /components\/ui\/.*\.tsx$/.test(path)).map(({ path, content }) => ({
  file: path.replace(/^src\/|\.tsx$/g, ""), content,
  names: [...content.matchAll(/export \{([^}]*)\}|export (?:function|const) (\w+)/g)].flatMap(([, list, one]) => (list ? list.split(",") : [one])).map((name) => name.trim()).filter((name) => /^[A-Z]\w*$/.test(name)),
}));
const helpers = readFileSync(join(here, "helpers.txt"), "utf8");

/** Everything a page needs to show one look as a new app would get it: the tokens, css and code of its prompt section around the kit's demo page. */
export const pageOf = async (look: Look, seed: string, content: Record<string, unknown>) => {
  const kit = typeof look === "string" ? look : look.kit;
  const section = designKitSection(look, seed, "", null);
  const code = section.split("```tsx\n")[1].split("\n```")[0];
  const theme = section.split("Theme file, over the starter's tokens")[1].split("```tsx")[0];
  const lines = theme.split("\n");
  const root = lines.find((line) => line.startsWith(":root { --radius"))!;
  const dark = lines.find((line) => line.startsWith(".dark { --background")) ?? "";
  const extra = lines.filter((line) => line !== root && line !== dark && /^(?:\* \{|h1, h2|body|\.)/.test(line)).join("\n");
  const wanted = [...code.matchAll(/\/\/ theme file: (.*)$/gm)].map(([, css]) => css).join("\n");
  const fonts = [...theme.matchAll(/(headings|text|everything) ([A-Z0-9][\w ]*?) (\d{3}(?:, \d{3})*) \(Vite/g)].map(([, use, name, weights]) => ({ use, name, weights: weights.split(", ") }));
  const text = fonts.find(({ use }) => use !== "headings")!;
  const display = fonts.find(({ use }) => use === "headings") ?? text;

  const patterned = typeof look !== "string" && look.texture !== "plain";
  // A page-wide ground would hide the pattern: the prompt says so too.
  const demo = readFileSync(demoOf(kit), "utf8").replace(/"[^"\n]*min-h-[^"\n]*"/g, (classes) => (patterned ? classes.replace(/(?<![\w:-])bg-background(?![\w/-]) ?/, "") : classes));
  const all = `${code}\n${helpers}\n${demo}`;
  const declared = new Set([...all.matchAll(/(?:function|const|type|class|interface) ([A-Z]\w*)/g)].map(([, name]) => name));
  const taken = new Set([...declared, "Map", "Set", "Image", "Link", "Array", "Object", "Date", "Math", "Number", "String", "Record"]);
  const used = [...new Set([...all.matchAll(/\b[A-Z][A-Za-z0-9]*\b/g)].map(([name]) => name))].filter((name) => !taken.has(name));
  const fromUi = ui.flatMap(({ file, names }) => { const some = names.filter((name) => used.includes(name)); return some.length > 0 ? [{ file, some }] : []; });
  const icons = used.filter((name) => name in lucide && !fromUi.some(({ some }) => some.includes(name)) && new RegExp(name.length > 1 ? `\\b${name}\\b` : `<${name}\\b`).test(all));
  const entry = `import * as React from "react";
import { createRoot } from "react-dom/client";
import { cn } from "@/lib/utils";
import type { LucideIcon } from "lucide-react";
${icons.length > 0 ? `import { ${icons.filter((name) => name !== "LucideIcon").join(", ")} } from "lucide-react";` : ""}
${fromUi.map(({ file, some }) => `import { ${some.join(", ")} } from "@/${file}";`).join("\n")}
import { useCallback, useEffect, useId, useMemo, useRef, useState, Fragment, type ComponentType, type CSSProperties, type FormEvent, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
const NavLink = ({ to, className, children, title }: any) => <a href="#" title={title} className={typeof className === "function" ? className({ isActive: to === "/" }) : className}>{children}</a>;
${all}
createRoot(document.getElementById("root")!).render(<Demo c={(window as any).__content} />);`;
  const { outputFiles } = await build({
    stdin: { contents: entry, loader: "tsx", resolveDir: app, sourcefile: `${kit}.tsx` }, bundle: true, write: false, format: "iife", jsx: "automatic", minify: true,
    nodePaths: [join(repo, "node_modules")], alias: { "@": join(app, "src") }, define: { "process.env.NODE_ENV": '"production"' }, logLevel: "silent",
  });

  const inline = theme.match(/In @theme inline add (.*)$/m)![1];
  const compiler = await compile(`${starterCss}
@theme inline { ${inline} --font-sans: "${text.name}", sans-serif; --font-display: "${display.name}", serif; --font-mono: "Geist Mono", ui-monospace, monospace; }
${root}\n${dark}\n@layer base { ${extra} }\n${wanted}\nbody { background-color: var(--background); color: var(--foreground); font-family: var(--font-sans); margin: 0; }`, { base: repo, onDependency: () => {} });
  const classes = new Scanner({}).scanFiles([{ content: all, extension: "tsx" }, ...ui.map(({ content: source }) => ({ content: source, extension: "tsx" })), { content: JSON.stringify(content).replace(/\\"/g, '"'), extension: "html" }]);
  const families = [...new Map([display, text].map((font) => [font.name, font])).values()].map(({ name, weights }) => `family=${name.replace(/ /g, "+")}:wght@${weights.join(";")}`).join("&");
  return {
    js: outputFiles[0].text, css: compiler.build(classes),
    fonts: `https://fonts.googleapis.com/css2?${families}&family=Geist+Mono:wght@400;500&display=block`,
    opensDark: theme.includes('first="dark"'), bothModes: Boolean(dark) && !theme.includes("No theme switch"),
  };
};
