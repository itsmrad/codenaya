import { builtinModules } from "node:module";
import { posix } from "node:path";

import { IMPORT_SPECIFIER, isLocal, localCandidates, RESOLVE_SUFFIXES, SOURCE_FILE, stripComments } from "./import-specifiers";

export { localCandidates, RESOLVE_SUFFIXES, stripComments };

/**
 * A tsconfig.json that references a tsconfig.app.json nobody wrote, an
 * index.html whose entry script doesn't exist, or a vite.config.ts that
 * imports a package missing from package.json, boots into a Vite error
 * overlay (#190). The sandbox checks for them before booting so the user gets
 * the missing file's or package's name instead.
 */

type ProjectFile = { path: string; content: string };

/** tsconfig files are JSONC: drop comments and trailing commas. */
const parseJsonc = (text: string): unknown => {
  try {
    return JSON.parse(stripComments(text).replace(/,(\s*[}\]])/g, "$1"));
  } catch {
    return null;
  }
};

/** Paths a tsconfig points at through `extends` and `references`. */
const tsconfigTargets = (tsconfig: ProjectFile, paths: Set<string>): string[] => {
  const config = parseJsonc(tsconfig.content) as {
    extends?: unknown;
    references?: unknown;
  } | null;
  if (!config || typeof config !== "object") return [];

  const dir = posix.dirname(tsconfig.path);
  const resolve = (target: string) => posix.normalize(posix.join(dir, target));

  const extendsList = [config.extends].flat().filter(
    (target): target is string => typeof target === "string" && isLocal(target),
  );
  const references = (Array.isArray(config.references) ? config.references : [])
    .map((reference) => (reference as { path?: unknown })?.path)
    .filter((target): target is string => typeof target === "string")
    .map((target) => {
      const resolved = resolve(target);
      // A reference may name a directory, meaning the tsconfig.json inside it.
      return resolved.endsWith(".json") || paths.has(resolved)
        ? resolved
        : posix.join(resolved, "tsconfig.json");
    });

  return [...extendsList.map(resolve), ...references];
};

/** The local module scripts index.html loads (`/src/main.tsx`). */
const htmlEntryTargets = (html: string): string[] =>
  [...html.matchAll(/<script\b[^>]*\bsrc=["']([^"']+)["'][^>]*>/gi)]
    .map((match) => match[1])
    .filter((src) => !/^(?:[a-z]+:)?\/\//i.test(src))
    .map((src) => posix.normalize(src.replace(/^\//, "").split(/[?#]/)[0]));

/**
 * Describes each file the project's config references but doesn't contain,
 * e.g. `tsconfig.app.json (referenced by tsconfig.json)`.
 */
export const missingReferencedFiles = (files: ProjectFile[]): string[] => {
  const paths = new Set(files.map((file) => file.path));
  const missing: string[] = [];

  for (const file of files) {
    const name = posix.basename(file.path);
    const targets = /^tsconfig[\w.-]*\.json$/.test(name)
      ? tsconfigTargets(file, paths)
      : file.path === "index.html"
        ? htmlEntryTargets(file.content)
        : [];

    for (const target of targets) {
      // Vite also serves public/ at the root.
      if (!paths.has(target) && !paths.has(`public/${target}`)) {
        missing.push(`${target} (referenced by ${file.path})`);
      }
    }
  }

  return missing;
};

// Tailwind v4 CSS pulls packages in too: `@import "tw-animate-css"`, `@plugin "@tailwindcss/typography"`.
const CSS_IMPORT = /@(?:import|plugin)\s+(?:url\(\s*)?["']([^"'\n]+)["']/g;
const BUILTINS = new Set(builtinModules);
// npm's name rules (legacy names may have capitals).
const NPM_NAME = /^(?:@[a-z0-9-~][a-z0-9-._~]*\/)?[a-z0-9-~][a-z0-9-._~]*$/i;

/** `react-dom/client` → `react-dom`, `@radix-ui/react-slot/x` → `@radix-ui/react-slot`. */
const packageName = (specifier: string): string | null => {
  // Relative and absolute paths, the "@/" and "~/" aliases, URLs and virtual modules.
  if (/^(?:\.|\/|@\/|~|#|[a-z]+:)/i.test(specifier)) return null;
  const parts = specifier.split("?")[0].split("/");
  const name = specifier.startsWith("@") ? parts.slice(0, 2).join("/") : parts[0];
  // UI copy like `"Open from" : "Closed"` also looks like an import: skip what no package could be named (#858).
  return BUILTINS.has(name) || !NPM_NAME.test(name) ? null : name;
};

/**
 * Describes each package the project's code or CSS imports but its package.json
 * doesn't declare, e.g. `@tailwindcss/vite (imported by vite.config.ts)`.
 */
export const undeclaredPackages = (
  files: ProjectFile[],
  // All project paths, so a CSS import of an untouched sibling file isn't read as a package.
  paths: Set<string> = new Set(files.map((file) => file.path)),
): string[] => {
  const manifest = files.find((file) => file.path === "package.json");
  const pkg = manifest ? (parseJsonc(manifest.content) as Record<string, unknown> | null) : null;
  if (!pkg || typeof pkg !== "object") return [];

  const declared = new Set(
    ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"].flatMap(
      (field) => Object.keys((pkg[field] as Record<string, string> | undefined) ?? {}),
    ),
  );
  // Workspace packages declare their own dependencies.
  const nestedPackages = files
    .filter((file) => file.path.endsWith("/package.json"))
    .map((file) => file.path.slice(0, -"package.json".length));
  const undeclared = new Map<string, string>();

  for (const file of files) {
    if (nestedPackages.some((dir) => file.path.startsWith(dir))) continue;
    // Vite serves public/ as-is, so its CSS imports are never resolved as packages.
    const isCss = file.path.endsWith(".css") && !file.path.startsWith("public/");
    if (!isCss && (!SOURCE_FILE.test(file.path) || file.path.endsWith(".d.ts"))) continue;
    for (const [, specifier] of stripComments(file.content).matchAll(
      isCss ? CSS_IMPORT : IMPORT_SPECIFIER,
    )) {
      // CSS resolves `@import "theme.css"` relative to the file before trying a package.
      if (isCss && paths.has(posix.join(posix.dirname(file.path), specifier))) continue;
      const name = packageName(specifier);
      if (name && !declared.has(name) && !undeclared.has(name)) {
        undeclared.set(name, file.path);
      }
    }
  }

  return [...undeclared].map(([name, path]) => `${name} (imported by ${path})`);
};

/**
 * Describes each relative or `@/` import that resolves to no project file,
 * e.g. `./components/Header (imported by src/App.tsx)`. `paths` may include
 * files whose content isn't in `files`, such as uploaded images.
 */
export const unresolvedImports = (
  files: ProjectFile[],
  paths: Set<string> = new Set(files.map((file) => file.path)),
): string[] => {
  const unresolved: string[] = [];

  for (const file of files) {
    if (!SOURCE_FILE.test(file.path) || file.path.endsWith(".d.ts")) continue;
    for (const [, specifier] of stripComments(file.content).matchAll(IMPORT_SPECIFIER)) {
      const candidates = localCandidates(file.path, specifier);
      // The TanStack router plugin writes routeTree.gen.ts on the first dev or build run.
      if (!candidates || /(?:^|\/)routeTree\.gen(?:\.[jt]s)?$/.test(candidates[0])) continue;
      const found = candidates.some((candidate) =>
        RESOLVE_SUFFIXES.some((suffix) => paths.has(candidate + suffix)),
      );
      if (!found) unresolved.push(`${specifier} (imported by ${file.path})`);
    }
  }

  return [...new Set(unresolved)];
};

// Routers we can't read statically: when present, report nothing rather than guess.
// shortcut: skip basename routers until their link prefixes can be resolved reliably.
const OPAQUE_ROUTER =
  /\b(?:createBrowserRouter|createHashRouter|createMemoryRouter|createRoutesFromElements|RouterProvider|useRoutes)\b|@tanstack\/react-router|from\s*["']wouter|<(?:BrowserRouter|HashRouter|MemoryRouter)\b[^>]*\bbasename\s*=/;
const LINK_TAG = /<(?:Link|NavLink|Navigate|a)\b[^>]*?\b(?:to|href)\s*=\s*(?:"([^"]*)"|'([^']*)'|\{\s*["']([^"'`$]*)["']\s*\})/g;
const NAVIGATE_CALL = /\bnavigate\(\s*["']([^"'`$]+)["']/g;

/** Splits a path into segments, ignoring slashes at the ends. */
const segmentsOf = (path: string) => path.split("/").filter(Boolean);

/** Whether `segments` is served by route `pattern`: params match one segment, `*` the rest. */
const routeMatches = (pattern: string, segments: string[]) => {
  const parts = segmentsOf(pattern);
  const fits = (from: number) => {
    for (const [i, part] of parts.entries()) {
      if (part === "*") return true;
      const segment = segments[from + i];
      if (segment === undefined || (!part.startsWith(":") && part.toLowerCase() !== segment.toLowerCase())) return false;
    }
    return from + parts.length === segments.length;
  };
  // A relative pattern is nested under a parent route we don't resolve: match any tail.
  return pattern.startsWith("/")
    ? fits(0)
    : segments.some((_, from) => fits(from));
};

/**
 * Describes each internal link to a static path no `<Route path>` serves, e.g.
 * `Link to /privacy has no route: add a page or remove the link (in src/Footer.tsx)`.
 * Conservative: reports nothing unless the routes are plain react-router JSX
 * with literal paths, since a false report sends the agent into a pointless repair.
 */
export const linksWithoutRoutes = (
  files: ProjectFile[],
  paths: Set<string> = new Set(files.map((file) => file.path)),
): string[] => {
  const sources = files
    .filter((file) => file.path.startsWith("src/") && SOURCE_FILE.test(file.path) && !file.path.endsWith(".d.ts"))
    .map((file) => ({ path: file.path, text: stripComments(file.content) }));
  if (sources.some(({ text }) => OPAQUE_ROUTER.test(text))) return [];

  const routes: string[] = [];
  for (const { text } of sources) {
    const tags = text.split(/<Route\b/).slice(1);
    for (const tag of tags) {
      const attr = tag.slice(0, 400).match(/\bpath\s*=\s*(?:"([^"]*)"|'([^']*)'|(\{))/);
      if (!attr) continue;
      const path = attr[1] ?? attr[2];
      // Dynamic or optional paths can't be matched reliably.
      if (path === undefined || /[?(]/.test(path)) return [];
      routes.push(path);
    }
  }
  if (routes.length === 0 || routes.some((path) => path === "*" || path === "/*")) return [];

  const publicPaths = [...paths].filter((path) => path.startsWith("public/"));
  const missing = new Map<string, string>();
  for (const { path: file, text } of sources) {
    for (const match of [...text.matchAll(LINK_TAG), ...text.matchAll(NAVIGATE_CALL)]) {
      const target = (match[1] ?? match[2] ?? match[3] ?? "").split(/[?#]/)[0];
      if (!target.startsWith("/") || target.startsWith("//") || /[${}]/.test(target)) continue;
      const segments = segmentsOf(target);
      // The root, API/serverless endpoints and public assets are not pages.
      if (segments.length === 0 || segments[0] === "api" || segments.some((part) => part.startsWith(".")) || /\.\w+$/.test(segments.at(-1)!)) continue;
      const publicTarget = `public/${segments.join("/")}`;
      if (publicPaths.some((path) => path === publicTarget || path.startsWith(`${publicTarget}/`))) continue;
      if (!routes.some((route) => routeMatches(route, segments)) && !missing.has(target)) {
        missing.set(target, file);
      }
    }
  }

  return [...missing].map(
    ([target, file]) => `Link to ${target} has no route: add a page or remove the link (in ${file})`,
  );
};

/** `{ to: "/calendar", label: "Calendar" }`: a menu kept as data, and TanStack's navigate({ to }). */
const MENU_DATA = /\b(?:to|href)\s*:\s*["'](\/[^"'`]*)["']/g;
const ROUTER_CALL = /\b(?:router\.(?:push|replace)|redirect|permanentRedirect)\(\s*["']([^"'`]+)["']/g;
/** Links put together at run time, which may lead to any page. */
const BUILT_LINK = /[`"']\/(?:\$\{|["']\s*\+)|\.(?:to|href|path)\.(?:slice|replace)\(/;
/** Pages people come to from elsewhere: a mail, a payment, a sign-in, a typed address. */
const ENTERED_FROM_OUTSIDE = /^(?:api|auth|admin|log-?in|sign-?(?:in|up)|callback|success|cancel\w*|thank\w*|confirm\w*|verif\w*|reset\w*|unsubscribe|invite|embed|print|offline|maintenance|not-?found|error|403|404|500|privacy\w*|terms\w*|imprint)$/i;
const NEXT_PAGE = /^(?:src\/)?app\/(?:(.*)\/)?page\.(?:[jt]sx?|mdx?)$/;
const NEXT_HANDLER = /^(?:src\/)?app\/(?:(.*)\/)?route\.[jt]s$/;

type Source = { path: string; text: string };
/** The app's pages as patterns (`/blog/:slug`), what else answers an address, and the sources without the routes' own definitions. */
type AppRoutes = { pages: string[]; others: string[]; texts: Source[] };

const nextRoutes = (sources: Source[], paths: Set<string>): AppRoutes | null => {
  const all = [...paths];
  // Rewrites, a base path or a second router can serve what the folders don't show.
  if (all.some((path) => /^(?:src\/)?(?:pages\/|(?:middleware|proxy)\.[jt]s$)/.test(path))) return null;
  if (sources.some(({ path, text }) => /^next\.config\./.test(path) && /\b(?:basePath|rewrites|redirects|i18n)\b/.test(text))) return null;
  const patterns = (file: RegExp) => all.flatMap((path) => {
    const match = path.match(file);
    const parts = (match?.[1] ?? "").split("/").filter((part) => part && !/^\([^.)]+\)$/.test(part));
    // Parallel, intercepted and private folders are no addresses of their own.
    if (!match || parts.some((part) => /^[@_(]/.test(part))) return [];
    return [`/${parts.map((part) => (/^\[{1,2}\.\.\./.test(part) ? "*" : part.replace(/^\[(.+)\]$/, ":$1"))).join("/")}`];
  });
  return { pages: patterns(NEXT_PAGE), others: patterns(NEXT_HANDLER), texts: sources };
};

const startRoutes = (sources: Source[]): AppRoutes => {
  const own = /\bcreateFileRoute\(\s*["']([^"']*)["']\s*\)/g;
  const pages = sources.flatMap(({ text }) => [...text.matchAll(own)].map(([, path]) => {
    const parts = path.split("/").filter((part) => part && !/^(?:_|\(.*\)$)/.test(part));
    return `/${parts.map((part) => (part === "$" ? "*" : part.replace(/_$/, "").replace(/^\$/, ":"))).join("/")}`;
  }));
  return { pages, others: [], texts: sources.map(({ path, text }) => ({ path, text: text.replace(own, "") })) };
};

const reactRouterRoutes = (sources: Source[]): AppRoutes | null => {
  if (sources.some(({ text }) => OPAQUE_ROUTER.test(text))) return null;
  const pages: string[] = [];
  for (const { text } of sources) {
    for (const tag of text.split(/<Route\b/).slice(1)) {
      const attr = tag.slice(0, 400).match(/\bpath\s*=\s*(?:"([^"]*)"|'([^']*)'|(\{))/);
      if (!attr) continue;
      const path = attr[1] ?? attr[2];
      if (path === undefined || /[?(]/.test(path)) return null;
      // The page for a wrong address is no page a link may lead to.
      if (/^\/?\*$/.test(path) && /^[^>]*?\belement\s*=\s*\{\s*<\w*(?:NotFound|404|Navigate)/.test(tag)) continue;
      pages.push(path);
    }
  }
  // Under a layout at "/", "calendar" is /calendar; under any other parent we don't know.
  const rootOnly = pages.every((path) => path === "/" || !path.startsWith("/"));
  const absolute = rootOnly ? pages.map((path) => `/${segmentsOf(path).join("/")}`) : pages;
  return { pages: absolute, others: [], texts: sources.map(({ path, text }) => ({ path, text: text.replace(/(<Route\b[^>]*?)\bpath\s*=\s*(?:"[^"]*"|'[^']*')/g, "$1") })) };
};

/**
 * Pages people can't get to, as lines for the agent: a link that leads to no
 * page, and a page no link leads to. For react-router, the Next.js App Router and
 * TanStack Start. Plain text matching: what can't be told for sure is left out.
 */
export const pagesOutOfReach = (files: ProjectFile[], paths: Set<string> = new Set(files.map((file) => file.path))): string[] => {
  const sources = files
    .filter(({ path }) => /^(?:src|app|components|lib|next\.config\.)/.test(path) && SOURCE_FILE.test(path) && !/\.d\.ts$|\.gen\.ts$|\.(?:test|spec)\.[jt]sx?$/.test(path))
    .map(({ path, content }) => ({ path, text: stripComments(content) }));
  const found = [...paths].some((path) => NEXT_PAGE.test(path)) ? nextRoutes(sources, paths)
    : sources.some(({ text }) => /\bcreateFileRoute\(/.test(text)) ? startRoutes(sources)
      : reactRouterRoutes(sources);
  if (!found || found.pages.length === 0) return [];
  const { pages, others, texts } = found;
  const served = [...pages, ...others];

  const broken = new Map<string, string>();
  for (const { path: file, text } of texts) {
    for (const match of [LINK_TAG, NAVIGATE_CALL, MENU_DATA, ROUTER_CALL].flatMap((pattern) => [...text.matchAll(pattern)])) {
      const target = (match[1] ?? match[2] ?? match[3] ?? "").split(/[?#]/)[0];
      if (!target.startsWith("/") || target.startsWith("//") || /[${}:*]/.test(target)) continue;
      const segments = segmentsOf(target);
      if (segments.length === 0 || segments[0] === "api" || segments.some((part) => part.startsWith(".")) || /\.\w+$/.test(segments.at(-1)!)) continue;
      const asset = `public/${segments.join("/")}`;
      if ([...paths].some((path) => path === asset || path.startsWith(`${asset}/`))) continue;
      if (!served.some((route) => routeMatches(route, segments))) broken.set(target, broken.get(target) ?? file);
    }
  }

  const everything = texts.map(({ text }) => text).join("\n");
  const named = new Set([...everything.matchAll(/["'`]([^"'`\s]+)["'`]/g)].map(([, text]) => segmentsOf(text.split(/[?#]/)[0]).join("/").toLowerCase()));
  const lonely = BUILT_LINK.test(everything) ? [] : [...new Set(pages)].filter((page) => {
    const segments = segmentsOf(page);
    const address = segments.join("/").toLowerCase();
    return page.startsWith("/") && segments.length > 0 && !/[:*]/.test(page) && !segments.some((part) => ENTERED_FROM_OUTSIDE.test(part)) &&
      // Also "calendar" alone: a relative link, or a page's id in a menu.
      !named.has(address) && !named.has(segments.at(-1)!.toLowerCase()) &&
      // The frame around pages that are linked.
      ![...named].some((name) => name.startsWith(`${address}/`));
  });

  return [
    ...[...broken].map(([target, file]) => `The link to ${target} leads to no page: add the page or take the link away (in ${file})`),
    ...lonely.map((page) => `No link leads to the page ${page}: put it in the menu, or where people look for it. Leave it if the user wanted it hidden`),
  ];
};
