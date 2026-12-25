import path from "node:path";

const root = path.join(import.meta.dirname, "..");

/** @type {import("next").NextConfig} */
export default {
  outputFileTracingRoot: root,
  // The root's typecheck covers this folder.
  typescript: { ignoreBuildErrors: true },
  agentRules: false,
  // Both off by default in the real app; on here, to look at them.
  env: { SHOW_PINNED_PAGES: "true", SHOW_EXPO_PHONE: "true" },
  turbopack: {
    root,
    // Each stands for exactly this import; the paths start at this folder.
    resolveAlias: {
      "@clerk/nextjs": "./fake/clerk.tsx",
      "@clerk/nextjs/server": "./fake/clerk-server.ts",
      "convex/react-clerk": "./fake/convex.tsx",
    },
  },
};
