import { describe, expect, it } from "vitest";

import { VITE_REACT_STARTER } from "@/features/conversations/inngest/vite-starter";

import {
  linksWithoutRoutes,
  pagesOutOfReach,
  missingReferencedFiles,
  undeclaredPackages,
  unresolvedImports,
} from "./missing-references";

const starter = () => VITE_REACT_STARTER.map((file) => ({ ...file }));
const without = (path: string) => starter().filter((file) => file.path !== path);

describe("missingReferencedFiles", () => {
  it("passes the agent's Vite + React starter", () => {
    expect(missingReferencedFiles(starter())).toEqual([]);
  });

  it("names a tsconfig reference the project doesn't contain", () => {
    expect(missingReferencedFiles(without("tsconfig.app.json"))).toEqual([
      "tsconfig.app.json (referenced by tsconfig.json)",
    ]);
  });

  it("names a missing index.html entry script", () => {
    expect(missingReferencedFiles(without("src/main.tsx"))).toEqual([
      "src/main.tsx (referenced by index.html)",
    ]);
  });

  it("reads JSONC tsconfigs with comments and trailing commas", () => {
    const files = [
      {
        path: "tsconfig.json",
        content: `{
  // Project references
  "extends": "./tsconfig.base.json",
  "references": [{ "path": "./tsconfig.node.json" }, /* app */ { "path": "./packages/web" },],
  "compilerOptions": { "paths": { "@/*": ["./src/*"] } },
}`,
      },
      { path: "tsconfig.node.json", content: "{}" },
    ];
    expect(missingReferencedFiles(files)).toEqual([
      "tsconfig.base.json (referenced by tsconfig.json)",
      "packages/web/tsconfig.json (referenced by tsconfig.json)",
    ]);
  });

  it("ignores package extends, remote scripts and public/ assets", () => {
    const files = [
      { path: "tsconfig.json", content: '{ "extends": "@tsconfig/vite-react/tsconfig.json" }' },
      {
        path: "index.html",
        content:
          '<script src="https://cdn.example.com/x.js"></script><script src="/vendor.js"></script>',
      },
      { path: "public/vendor.js", content: "" },
    ];
    expect(missingReferencedFiles(files)).toEqual([]);
  });

  it("stays out of the way when a config can't be parsed", () => {
    expect(missingReferencedFiles([{ path: "tsconfig.json", content: "{ nope" }])).toEqual([]);
  });
});

describe("undeclaredPackages", () => {
  const withPackageJson = (pkg: object, files: { path: string; content: string }[]) => [
    { path: "package.json", content: JSON.stringify(pkg) },
    ...files,
  ];

  it("passes the agent's Vite + React starter", () => {
    expect(undeclaredPackages(starter())).toEqual([]);
  });

  it("names a package a config imports after package.json dropped it", () => {
    const files = starter().map((file) =>
      file.path === "package.json"
        ? { ...file, content: file.content.replace(/\s*"@tailwindcss\/vite": "[^"]+",?/, "") }
        : file,
    );
    expect(undeclaredPackages(files)).toEqual([
      "@tailwindcss/vite (imported by vite.config.ts)",
    ]);
  });

  it("names a package the starter's CSS imports after package.json dropped it (#331)", () => {
    const files = starter().map((file) =>
      file.path === "package.json"
        ? { ...file, content: file.content.replace(/\s*"tw-animate-css": "[^"]+",?/, "") }
        : file,
    );
    expect(undeclaredPackages(files)).toEqual(["tw-animate-css (imported by src/index.css)"]);
  });

  it("reads CSS @import and @plugin, skipping local files, URLs and public/", () => {
    const files = withPackageJson({ devDependencies: { tailwindcss: "^4" } }, [
      {
        path: "src/styles/app.css",
        content: [
          '@import "tailwindcss";',
          '@import "theme.css";',
          '@import "./tokens.css";',
          '@import url("https://fonts.googleapis.com/css2?family=Inter");',
          '@import url("@fontsource/inter/400.css");',
          '@plugin "@tailwindcss/typography";',
          '/* @import "commented-out"; */',
        ].join("\n"),
      },
      { path: "src/styles/theme.css", content: "" },
      { path: "src/styles/tokens.css", content: "" },
      { path: "public/a.css", content: '@import "b.css";' },
    ]);
    expect(undeclaredPackages(files)).toEqual([
      "@fontsource/inter (imported by src/styles/app.css)",
      "@tailwindcss/typography (imported by src/styles/app.css)",
    ]);
  });

  it("reads package names from subpaths, scopes, dynamic imports and require", () => {
    const files = withPackageJson({ dependencies: { react: "18" } }, [
      {
        path: "src/main.tsx",
        content: [
          'import { createRoot } from "react-dom/client";',
          'import "@fontsource/inter/400.css";',
          'const Chart = lazy(() => import("recharts"));',
          'const x = require("lodash/merge");',
          'import React from "react";',
        ].join("\n"),
      },
    ]);
    expect(undeclaredPackages(files)).toEqual([
      "react-dom (imported by src/main.tsx)",
      "@fontsource/inter (imported by src/main.tsx)",
      "recharts (imported by src/main.tsx)",
      "lodash (imported by src/main.tsx)",
    ]);
  });

  it("reads every import and export form, including multi-line ones", () => {
    const files = withPackageJson({}, [
      {
        path: "src/components/booking-form.tsx",
        content: [
          'import DefaultExport from "default-pkg";',
          'import { named } from "named-pkg";',
          'import * as ns from "namespace-pkg";',
          'import type { T } from "type-pkg";',
          'import "side-effect-pkg";',
          'export { thing } from "reexport-pkg";',
          'export * from "@scope/star/sub/path";',
          "import {",
          "  a, // don't; really",
          "  b,",
          '} from "multi-line-pkg";',
          'import D, { c } from "default-and-named-pkg";',
          'export * as ns from "namespace-reexport-pkg";',
          'import{d as e}from"minified-pkg";',
          'import { "a b" as f } from "string-name-pkg";',
          'import source wasm from "source-phase-pkg";',
        ].join("\n"),
      },
    ]);
    expect(undeclaredPackages(files).map((line) => line.split(" ")[0])).toEqual([
      "default-pkg",
      "named-pkg",
      "namespace-pkg",
      "type-pkg",
      "side-effect-pkg",
      "reexport-pkg",
      "@scope/star",
      "multi-line-pkg",
      "default-and-named-pkg",
      "namespace-reexport-pkg",
      "minified-pkg",
      "string-name-pkg",
      "source-phase-pkg",
    ]);
  });

  it("scans a big ASI-style data file in linear time", () => {
    const content = Array.from({ length: 75_000 }, (_, i) => `export const a${i} = ${i}`).join("\n");
    const start = performance.now();
    expect(undeclaredPackages(withPackageJson({}, [{ path: "src/data.ts", content }]))).toEqual([]);
    // The old lazy scan took about a minute on this ~1.5 MB file.
    expect(performance.now() - start).toBeLessThan(500);
  });

  it.each([
    ["unclosed import lists", "import type {\n".repeat(75_000)],
    ["a long run of spaces after import", `import${" ".repeat(40_000)}x`],
  ])("scans %s in linear time", (_, content) => {
    const start = performance.now();
    expect(undeclaredPackages(withPackageJson({}, [{ path: "src/broken.ts", content }]))).toEqual([]);
    expect(performance.now() - start).toBeLessThan(500);
  });

  // shortcut: a `}` inside a string-name import (`{ "a}b" as c }`) hides the package; upgrade if one shows up.

  it("doesn't read the word from in UI copy as an import (#858)", () => {
    const files = withPackageJson({ dependencies: { react: "19" } }, [
      {
        path: "src/components/booking-form.tsx",
        content: [
          'import { useState } from "react";',
          "export function BookingForm({ open }: { open: boolean }) {",
          "  const note = `Open from` + (open ? `` : ` : `);",
          "  return (",
          "    <form>",
          '      <p>{open ? "Open from" : "Closed"}</p>',
          '      <p>Tune-ups from "$49", drop-offs from \'9am\'</p>',
          "      <p>{note}</p>",
          "    </form>",
          "  );",
          "}",
        ].join("\n"),
      },
    ]);
    expect(undeclaredPackages(files)).toEqual([]);
  });

  it("ignores relative paths, aliases, builtins, comments and workspace packages", () => {
    const files = withPackageJson({}, [
      {
        path: "src/App.tsx",
        content: [
          'import { cn } from "@/lib/utils";',
          'import Button from "./Button";',
          'import { fileURLToPath } from "node:url";',
          'import path from "path";',
          'import icon from "/vite.svg";',
          '// import { motion } from "framer-motion";',
          'const url = "https://example.com"; // from "nowhere"',
        ].join("\n"),
      },
      { path: "src/vite-env.d.ts", content: 'declare module "untyped" { import x from "y"; }' },
      { path: "packages/web/package.json", content: "{}" },
      { path: "packages/web/src/index.ts", content: 'import z from "zod";' },
    ]);
    expect(undeclaredPackages(files)).toEqual([]);
  });

  it("stays out of the way without a readable package.json", () => {
    const files = [{ path: "src/main.tsx", content: 'import "react";' }];
    expect(undeclaredPackages(files)).toEqual([]);
    expect(undeclaredPackages([{ path: "package.json", content: "{ nope" }, ...files])).toEqual([]);
  });
});

describe("unresolvedImports", () => {
  it("passes the agent's Vite + React starter", () => {
    expect(unresolvedImports(starter())).toEqual([]);
  });

  it("names a relative import with no file behind it", () => {
    const files = [
      ...starter(),
      { path: "src/pages/Home.tsx", content: 'import { Header } from "../components/Header";\n' },
    ];
    expect(unresolvedImports(files)).toEqual([
      "../components/Header (imported by src/pages/Home.tsx)",
    ]);
  });

  it("resolves extensions, index files, the @/ alias and query suffixes", () => {
    const files = [
      {
        path: "src/App.tsx",
        content: [
          'import "./index.css";',
          'import { Button } from "@/components/ui";',
          'import logo from "./logo.svg?url";',
          'const Page = lazy(() => import("./pages/Page"));',
          '// import { Gone } from "./gone";',
          'import { helper } from "./lib/helper.js";',
          "const messages = import(`./locales/${lang}.json`);",
        ].join("\n"),
      },
      { path: "src/index.css", content: "" },
      { path: "src/components/ui/index.ts", content: "" },
      { path: "src/pages/Page.tsx", content: "" },
      { path: "src/lib/helper.ts", content: "" },
    ];
    // The logo is an uploaded image: a known path without text content.
    const paths = new Set([...files.map((file) => file.path), "src/logo.svg"]);
    expect(unresolvedImports(files, paths)).toEqual([]);
  });

  it("names a missing @/ import", () => {
    const files = [{ path: "src/App.tsx", content: 'import { cn } from "@/lib/utils";\n' }];
    expect(unresolvedImports(files)).toEqual(["@/lib/utils (imported by src/App.tsx)"]);
  });

  it("accepts TanStack Start's ?url CSS import and its not-yet-generated route tree", () => {
    const files = [
      { path: "src/router.tsx", content: 'import { routeTree } from "./routeTree.gen";\n' },
      { path: "src/routes/__root.tsx", content: 'import appCss from "../styles/app.css?url";\nimport raw from "../styles/app.css?raw";\n' },
      { path: "src/styles/app.css", content: '@import "tailwindcss";' },
    ];
    expect(unresolvedImports(files)).toEqual([]);
    expect(missingReferencedFiles(files)).toEqual([]);
    expect(unresolvedImports([{ path: "src/routes/__root.tsx", content: 'import appCss from "../styles/missing.css?url";' }])).toEqual([
      "../styles/missing.css?url (imported by src/routes/__root.tsx)",
    ]);
  });
});

describe("linksWithoutRoutes", () => {
  const app = (routes: string, links: string, extra: Record<string, string> = {}) => [
    { path: "src/App.tsx", content: `<Routes>${routes}</Routes>` },
    { path: "src/Footer.tsx", content: links },
    ...Object.entries(extra).map(([path, content]) => ({ path, content })),
  ];
  const route = (path: string) => `<Route path="${path}" element={<Page />} />`;

  it("passes the starter", () => {
    expect(linksWithoutRoutes(starter())).toEqual([]);
  });

  it("flags a link no route serves, whatever the link syntax", () => {
    const links = `<Link to="/privacy">P</Link> <a href='/terms?x=1#top'>T</a> <NavLink to={"/about"} /> <button onClick={() => navigate("/pricing")} />`;
    expect(linksWithoutRoutes(app(route("/"), links))).toEqual([
      "Link to /privacy has no route: add a page or remove the link (in src/Footer.tsx)",
      "Link to /terms has no route: add a page or remove the link (in src/Footer.tsx)",
      "Link to /about has no route: add a page or remove the link (in src/Footer.tsx)",
      "Link to /pricing has no route: add a page or remove the link (in src/Footer.tsx)",
    ]);
  });

  it("accepts defined routes, params and nested relative routes", () => {
    const routes = route("/privacy") + route("/blog/:slug") + `<Route path="/app">${route("settings")}</Route>`;
    const links = `<Link to="/privacy" /> <Link to="/blog/hello" /> <Link to="/app/settings" /> <Link to="/" />`;
    expect(linksWithoutRoutes(app(routes, links))).toEqual([]);
    expect(linksWithoutRoutes(app(routes, `<Link to="/blog" /> <Link to="/blog/a/b" />`))).toHaveLength(2);
  });

  it("treats a catch-all route as serving everything", () => {
    expect(linksWithoutRoutes(app(route("/") + route("*"), `<Link to="/privacy" />`))).toEqual([]);
  });

  it("serves the rest of a splat route", () => {
    const routes = route("/docs/*");
    expect(linksWithoutRoutes(app(routes, `<Link to="/docs/a/b" /> <Link to="/other" />`))).toEqual([
      "Link to /other has no route: add a page or remove the link (in src/Footer.tsx)",
    ]);
  });

  it("skips hash, external, mailto, tel, dynamic, API and asset links", () => {
    const links = [
      `<a href="#top">`, `<a href="https://x.com/privacy">`, `<a href="//cdn.x.com/a">`, `<a href="mailto:a@b.c">`,
      `<a href="tel:123">`, "<Link to={`/u/${id}`} />", `<Link to={path} />`, `<a href="/brochure.pdf">`,
      `<a href="/api/export">`, `<Link to="privacy">`,
    ].join(" ");
    expect(linksWithoutRoutes(app(route("/"), links))).toEqual([]);
  });

  it("reports nothing when the router can't be read statically", () => {
    const links = `<Link to="/privacy" />`;
    expect(linksWithoutRoutes(app("", links))).toEqual([]);
    expect(linksWithoutRoutes(app(route("/"), links, { "src/router.tsx": "createBrowserRouter([])" }))).toEqual([]);
    expect(linksWithoutRoutes(app(`<Route path={ROUTES.home} />`, links))).toEqual([]);
    expect(linksWithoutRoutes(app(route("/legal/:page?"), links))).toEqual([]);
  });

  it("matches route and link segments case-insensitively", () => {
    const routes = route("/privacy") + route("/ABOUT") + route("/Blog/:slug");
    expect(linksWithoutRoutes(app(routes, `<a href="/Privacy" /> <Link to="/about" /> <Link to="/BLOG/post" />`))).toEqual([]);
  });

  it.each(['"/app"', '{"/app"}', '{basePath}'])("skips BrowserRouter basenames: %s", (basename) => {
    const files = app(route("/x"), `<a href="/app/x" /> <a href="/missing" />`, {
      "src/main.tsx": `<BrowserRouter basename=${basename}><App /></BrowserRouter>`,
    });
    expect(linksWithoutRoutes(files)).toEqual([]);
  });

  it("keeps skipping createBrowserRouter projects with basenames", () => {
    expect(linksWithoutRoutes(app(route("/x"), `<a href="/app/x" />`, {
      "src/router.tsx": 'createBrowserRouter([{ path: "/x" }], { basename: "/app" })',
    }))).toEqual([]);
  });

  it("skips dot-leading segments anywhere in a link", () => {
    const links = `<a href="/.netlify/functions/x" /> <a href="/app/.well-known/config" /> <a href="/missing" />`;
    expect(linksWithoutRoutes(app(route("/"), links))).toEqual([
      "Link to /missing has no route: add a page or remove the link (in src/Footer.tsx)",
    ]);
  });

  it("skips extensionless public files and directories without skipping similar paths", () => {
    const files = app(route("/"), `<a href="/download" /> <a href="/docs/?v=1#top" /> <a href="/docs-missing" />`, {
      "public/download": "content",
      "public/docs/index.html": "content",
    });
    expect(linksWithoutRoutes(files)).toEqual([
      "Link to /docs-missing has no route: add a page or remove the link (in src/Footer.tsx)",
    ]);
  });

  it("uses the complete path list for public uploads without text content", () => {
    const files = app(route("/"), `<a href="/downloads" /> <a href="/docs/" />`);
    const paths = new Set([...files.map((file) => file.path), "public/downloads", "public/docs/upload.pdf"]);
    expect(linksWithoutRoutes(files, paths)).toEqual([]);
  });
});

describe("pagesOutOfReach", () => {
  const files = (contents: Record<string, string>) => Object.entries(contents).map(([path, content]) => ({ path, content }));
  const page = "export default function Page() { return null; }";
  const noPage = (target: string, file: string) => `The link to ${target} leads to no page: add the page or take the link away (in ${file})`;
  const noLink = (target: string) => `No link leads to the page ${target}: put it in the menu, or where people look for it. Leave it if the user wanted it hidden`;

  it("passes the starter", () => {
    expect(pagesOutOfReach(starter())).toEqual([]);
  });

  it("names a menu item without its page, and a page without a link, in react-router", () => {
    const app = `<Routes><Route path="/" element={<Home />} /><Route path="/calendar" element={<Calendar />} /><Route path="*" element={<NotFound />} /></Routes>`;
    expect(pagesOutOfReach(files({
      "src/App.tsx": app,
      "src/menu.ts": `export const menu = [{ to: "/", label: "Today" }, { to: "/journal", label: "Journal" }];`,
    }))).toEqual([noPage("/journal", "src/menu.ts"), noLink("/calendar")]);
    expect(pagesOutOfReach(files({ "src/App.tsx": app, "src/nav.tsx": `<Link to="/calendar">Calendar</Link>` }))).toEqual([]);
  });

  it("knows pages under a layout, and the layout of linked pages", () => {
    const layout = `<Route path="/" element={<Layout />}><Route path="journal" element={<A />} /><Route path="calendar" element={<B />} /></Route>`;
    expect(pagesOutOfReach(files({ "src/App.tsx": `${layout}<NavLink to="/journal" />` }))).toEqual([noLink("/calendar")]);
    expect(pagesOutOfReach(files({ "src/App.tsx": `<Route path="/shop" element={<Shop />} /><Route path="/shop/bread" element={<Bread />} /><Link to="/shop/bread" />` }))).toEqual([]);
  });

  it("reads the pages of a Next.js app from its folders", () => {
    const app = {
      "src/app/page.tsx": page, "src/app/(shop)/cart/page.tsx": page, "src/app/orders/[id]/page.tsx": page,
      "src/app/docs/[[...slug]]/page.tsx": page, "src/app/export/route.ts": "export const GET = () => {};", "src/app/calendar/page.tsx": page,
    };
    const nav = `<Link href="/cart" /> <Link href="/orders/1" /> <Link href="/docs/a/b" /> <Link href="/docs" /> <a href="/export" />`;
    expect(pagesOutOfReach(files({ ...app, "src/components/nav.tsx": `${nav} <button onClick={() => router.push("/help")} />` })))
      .toEqual([noPage("/help", "src/components/nav.tsx"), noLink("/calendar")]);
    expect(pagesOutOfReach(files({ ...app, "next.config.ts": "export default { async rewrites() { return []; } }" }))).toEqual([]);
  });

  it("reads the pages of a TanStack Start app from its routes", () => {
    const route = (path: string, body = "") => `export const Route = createFileRoute("${path}")({ component: Page });${body}`;
    expect(pagesOutOfReach(files({
      "src/routes/index.tsx": route("/", `<Link to="/about" /> <Link to="/posts/$id" params={{ id }} /> <Link to="/team" />`),
      "src/routes/_site/about.tsx": route("/_site/about", `navigate({ to: "/posts/3" })`),
      "src/routes/posts.$id.tsx": route("/posts/$id"),
      "src/routes/calendar.tsx": route("/calendar"),
    }))).toEqual([noPage("/team", "src/routes/index.tsx"), noLink("/calendar")]);
  });

  it("says nothing where the text can't tell", () => {
    const app = (rest: string) => files({ "src/App.tsx": `<Route path="/" element={<Home />} /><Route path="/calendar" element={<Calendar />} />${rest}` });
    for (const rest of [
      "<Link to={`/${id}`} />", `<Link to="calendar" />`, `const tabs = ["calendar"];`, `navigate("/calendar?day=1")`,
      `<Link to="/calendar" /> <a href="#top" /> <a href="https://example.com/x" /> <a href="/menu.pdf" /> <a href="/api/x" />`,
    ]) expect(pagesOutOfReach(app(rest)), rest).toEqual([]);
    expect(pagesOutOfReach(files({ "src/App.tsx": `<Route path="/privacy" /><Route path="/auth/callback" /><Route path="/day/:id" />` }))).toEqual([]);
    expect(pagesOutOfReach(files({ "src/App.tsx": `createBrowserRouter([{ path: "/calendar" }])` }))).toEqual([]);
  });
});
