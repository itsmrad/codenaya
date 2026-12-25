export type Framework = "vite" | "next" | "tanstack-start" | "expo";

type PackageJson = { scripts?: Record<string, unknown>; dependencies?: Record<string, unknown>; devDependencies?: Record<string, unknown> };

const hasDep = (pkg: PackageJson | null | undefined, name: string) =>
  !!(pkg?.dependencies?.[name] ?? pkg?.devDependencies?.[name]);

/**
 * The framework a project is built with, from its root file paths (and its
 * parsed package.json, when given): Next.js wins over TanStack Start, which
 * wins over plain Vite (a Start app has a vite.config too), then Expo; null when none.
 */
export const detectFramework = (paths: Iterable<string>, pkg?: PackageJson | null): Framework | null => {
  const all = [...paths];
  if (!all.includes("package.json")) return null;
  const usesNext = all.some((path) => /^next\.config\.[cm]?[jt]s$/.test(path)) || hasDep(pkg, "next");
  if (usesNext) return "next";
  const usesVite = all.some((path) => /^vite\.config\.[cm]?[jt]s$/.test(path));
  // Without a parsed package.json, Start's root route is the tell. With one, the dependency
  // decides, since a plain TanStack Router + Vite SPA has the same root route.
  if (hasDep(pkg, "@tanstack/react-start") || (!pkg && usesVite && all.includes("src/routes/__root.tsx"))) {
    return "tanstack-start";
  }
  if (usesVite) return "vite";
  if (!pkg) {
    // Expo Router's root layout beside an app config is the tell.
    return all.some((path) => /^app\.(?:json|config\.[cm]?[jt]s)$/.test(path)) &&
      all.some((path) => /^(?:src\/)?app\/_layout\.[jt]sx?$/.test(path)) ? "expo" : null;
  }
  // A dev script that runs something else (a server beside the app) keeps deciding for itself.
  const dev = pkg.scripts?.dev;
  return hasDep(pkg, "expo") && (typeof dev !== "string" || /\bexpo\b/.test(dev)) ? "expo" : null;
};

/** Frameworks whose dev server the in-browser engine can't run, so the preview always uses the E2B sandbox. */
export const needsSandbox = (framework: Framework | null | undefined) =>
  framework === "next" || framework === "tanstack-start" || framework === "expo";
