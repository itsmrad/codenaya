import path from "node:path";

const root = path.join(import.meta.dirname, "..");
const fake = (file) => path.join(import.meta.dirname, "fake", file);

/** @type {import("next").NextConfig} */
export default {
  outputFileTracingRoot: root,
  experimental: { externalDir: true },
  // The root's typecheck covers this folder.
  typescript: { ignoreBuildErrors: true },
  agentRules: false,
  webpack: (config) => {
    config.resolve.alias = {
      ...config.resolve.alias,
      "@": path.join(root, "src"),
      "@clerk/nextjs$": fake("clerk.tsx"),
      "@clerk/nextjs/server$": fake("clerk-server.ts"),
      // Exported for `import` only, which webpack misses from outside the app's folder.
      "@react-symbols/icons/utils$": path.join(root, "node_modules/@react-symbols/icons/build/utils/index.mjs"),
      "convex/react-clerk$": fake("convex.tsx"),
    };
    return config;
  },
};
