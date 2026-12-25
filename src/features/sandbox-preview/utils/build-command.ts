import type { Framework } from "./framework";

/**
 * The production build: `tsc --noEmit` then `vite build`, or `next build`
 * alone (it type-checks itself, and tsc before it would miss `next-env.d.ts`).
 * Expo exports its web version, the one the preview shows.
 * TanStack Start builds first: `vite build` generates src/routeTree.gen.ts, which tsc needs.
 */
export const buildCommand = (framework: Framework, paths: Set<string>) => {
  if (framework === "next") return "NEXT_TELEMETRY_DISABLED=1 npx next build";
  if (framework === "tanstack-start") return "npx vite build && npx tsc --noEmit";
  const tsconfig = ["tsconfig.app.json", "tsconfig.json"].find((path) => paths.has(path));
  return [tsconfig && `npx tsc --noEmit -p ${tsconfig}`, framework === "expo" ? "EXPO_NO_TELEMETRY=1 npx expo export --platform web" : "npx vite build"].filter(Boolean).join(" && ");
};
