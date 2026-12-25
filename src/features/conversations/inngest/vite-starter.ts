/**
 * The known-good Vite + React + TypeScript + Tailwind + shadcn starter the
 * agent builds on (#190). Hand-written scaffolds kept booting into a Vite
 * error overlay: a missing "@" alias, or a tsconfig.json that references a
 * tsconfig.app.json nobody wrote. Every file here boots in the E2B preview
 * as-is; the agent extends it instead of reinventing the config.
 */

import { VITE_STARTER_UI } from "./vite-starter-ui";

const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;

// Exact versions, newest within the known-good majors (npm view, 2026-11-15): a
// range resolves today's newest, which an older cached packument may lack (ETARGET).
export const VITE_DEPENDENCIES = {
  "@fontsource/inter": "5.3.0",
  "@hookform/resolvers": "7.0.6",
  "@radix-ui/react-avatar": "1.3.1",
  "@radix-ui/react-dialog": "1.3.1",
  "@radix-ui/react-dropdown-menu": "2.2.1",
  "@radix-ui/react-label": "2.1.17",
  "@radix-ui/react-select": "2.4.1",
  "@radix-ui/react-separator": "1.2.0",
  "@radix-ui/react-slot": "1.5.0",
  "@radix-ui/react-tabs": "1.2.1",
  "@radix-ui/react-tooltip": "1.4.1",
  sonner: "2.0.8",
  "class-variance-authority": "0.7.1",
  clsx: "2.1.1",
  "lucide-react": "1.73.0",
  react: "19.3.1",
  "react-dom": "19.3.1",
  "react-hook-form": "7.92.0",
  "react-router-dom": "7.18.5",
  "tailwind-merge": "3.7.0",
  zod: "4.6.7",
};

export const VITE_DEV_DEPENDENCIES = {
  "@tailwindcss/vite": "4.3.5",
  "@types/node": "22.20.5",
  "@types/react": "19.3.0",
  "@types/react-dom": "19.3.0",
  "@vitejs/plugin-react": "6.3.0",
  tailwindcss: "4.3.5",
  "tw-animate-css": "1.4.0",
  typescript: "5.9.3",
  vite: "8.3.8",
};

// What `npm run lint` and checkBuild's lint need (#336). The Vite starter only.
// eslint-plugin-react-hooks 5: from 6 on it brings Babel and Zod with it.
export const VITE_LINT_DEPENDENCIES = {
  eslint: "9.39.5",
  "eslint-plugin-jsx-a11y": "6.10.2",
  "eslint-plugin-react-hooks": "5.2.0",
  "eslint-plugin-react-refresh": "0.5.8",
  "typescript-eslint": "8.77.0",
};

// Only broken Hook rules are errors: nothing else here breaks a running app.
const ESLINT_CONFIG = `import jsxA11y from "eslint-plugin-jsx-a11y";
import reactHooks from "eslint-plugin-react-hooks";
import reactRefresh from "eslint-plugin-react-refresh";
import tseslint from "typescript-eslint";

export default [
  { ignores: ["dist", "src/components/ui"] },
  {
    files: ["**/*.{ts,tsx}"],
    languageOptions: { parser: tseslint.parser },
    plugins: {
      "@typescript-eslint": tseslint.plugin,
      "jsx-a11y": jsxA11y,
      "react-hooks": reactHooks,
      "react-refresh": reactRefresh,
    },
    rules: {
      "react-hooks/rules-of-hooks": "error",
      "react-hooks/exhaustive-deps": "warn",
      "react-refresh/only-export-components": ["warn", { allowConstantExport: true }],
      "jsx-a11y/alt-text": "warn",
      "jsx-a11y/anchor-is-valid": "warn",
      "jsx-a11y/control-has-associated-label": "warn",
      "jsx-a11y/label-has-associated-control": "warn",
    },
  },
];
`;

const PACKAGE_JSON = json({
  name: "app",
  private: true,
  version: "0.0.0",
  type: "module",
  scripts: {
    dev: "vite",
    build: "vite build",
    preview: "vite preview",
    lint: "eslint src",
  },
  dependencies: VITE_DEPENDENCIES,
  devDependencies: { ...VITE_DEV_DEPENDENCIES, ...VITE_LINT_DEPENDENCIES },
});

const VITE_CONFIG = `import { fileURLToPath, URL } from "node:url";

import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
    // One React for every package, even one that ships its own nested copy.
    dedupe: ["react", "react-dom"],
  },
  // Pre-bundle the starter's libraries on the first pass: a dependency found later
  // re-optimizes mid-load, and the page briefly runs two React copies ("Invalid hook call").
  optimizeDeps: {
    include: [
      "@hookform/resolvers/zod",
      "@radix-ui/react-avatar",
      "@radix-ui/react-dialog",
      "@radix-ui/react-dropdown-menu",
      "@radix-ui/react-label",
      "@radix-ui/react-select",
      "@radix-ui/react-separator",
      "@radix-ui/react-slot",
      "@radix-ui/react-tabs",
      "@radix-ui/react-tooltip",
      "sonner",
      "class-variance-authority",
      "clsx",
      "lucide-react",
      "react-hook-form",
      "react-router-dom",
      "tailwind-merge",
      "zod",
    ],
  },
});
`;

const TSCONFIG = json({
  files: [],
  references: [{ path: "./tsconfig.app.json" }, { path: "./tsconfig.node.json" }],
  compilerOptions: { baseUrl: ".", paths: { "@/*": ["./src/*"] } },
});

const TSCONFIG_APP = json({
  compilerOptions: {
    target: "ES2020",
    useDefineForClassFields: true,
    lib: ["ES2020", "DOM", "DOM.Iterable"],
    module: "ESNext",
    skipLibCheck: true,
    moduleResolution: "bundler",
    allowImportingTsExtensions: true,
    isolatedModules: true,
    moduleDetection: "force",
    noEmit: true,
    jsx: "react-jsx",
    strict: true,
    noFallthroughCasesInSwitch: true,
    baseUrl: ".",
    paths: { "@/*": ["./src/*"] },
  },
  include: ["src"],
});

const TSCONFIG_NODE = json({
  compilerOptions: {
    target: "ES2022",
    lib: ["ES2023"],
    module: "ESNext",
    skipLibCheck: true,
    moduleResolution: "bundler",
    allowImportingTsExtensions: true,
    isolatedModules: true,
    moduleDetection: "force",
    noEmit: true,
    strict: true,
  },
  include: ["vite.config.ts"],
});

const INDEX_HTML = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>App</title>
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="/src/main.tsx"></script>
  </body>
</html>
`;

const COMPONENTS_JSON = json({
  $schema: "https://ui.shadcn.com/schema.json",
  style: "new-york",
  rsc: false,
  tsx: true,
  tailwind: {
    config: "",
    css: "src/index.css",
    baseColor: "neutral",
    cssVariables: true,
    prefix: "",
  },
  iconLibrary: "lucide",
  aliases: {
    components: "@/components",
    utils: "@/lib/utils",
    ui: "@/components/ui",
    lib: "@/lib",
    hooks: "@/hooks",
  },
});

export const INDEX_CSS = `@import "tailwindcss";
@import "tw-animate-css";

@custom-variant dark (&:is(.dark *));

@theme inline {
  --font-sans: "Inter", ui-sans-serif, system-ui, sans-serif;
  --radius-sm: calc(var(--radius) - 4px);
  --radius-md: calc(var(--radius) - 2px);
  --radius-lg: var(--radius);
  --radius-xl: calc(var(--radius) + 4px);
  --color-background: var(--background);
  --color-foreground: var(--foreground);
  --color-card: var(--card);
  --color-card-foreground: var(--card-foreground);
  --color-popover: var(--popover);
  --color-popover-foreground: var(--popover-foreground);
  --color-primary: var(--primary);
  --color-primary-foreground: var(--primary-foreground);
  --color-secondary: var(--secondary);
  --color-secondary-foreground: var(--secondary-foreground);
  --color-muted: var(--muted);
  --color-muted-foreground: var(--muted-foreground);
  --color-accent: var(--accent);
  --color-accent-foreground: var(--accent-foreground);
  --color-destructive: var(--destructive);
  --color-destructive-foreground: var(--destructive-foreground);
  --color-border: var(--border);
  --color-input: var(--input);
  --color-ring: var(--ring);
  --color-chart-1: var(--chart-1);
  --color-chart-2: var(--chart-2);
  --color-chart-3: var(--chart-3);
  --color-chart-4: var(--chart-4);
  --color-chart-5: var(--chart-5);
  --color-sidebar: var(--sidebar);
  --color-sidebar-foreground: var(--sidebar-foreground);
  --color-sidebar-primary: var(--sidebar-primary);
  --color-sidebar-primary-foreground: var(--sidebar-primary-foreground);
  --color-sidebar-accent: var(--sidebar-accent);
  --color-sidebar-accent-foreground: var(--sidebar-accent-foreground);
  --color-sidebar-border: var(--sidebar-border);
  --color-sidebar-ring: var(--sidebar-ring);
}

:root {
  --background: oklch(1 0 0);
  --foreground: oklch(0.145 0 0);
  --card: oklch(1 0 0);
  --card-foreground: oklch(0.145 0 0);
  --popover: oklch(1 0 0);
  --popover-foreground: oklch(0.145 0 0);
  --primary: oklch(0.205 0 0);
  --primary-foreground: oklch(0.985 0 0);
  --secondary: oklch(0.97 0 0);
  --secondary-foreground: oklch(0.205 0 0);
  --muted: oklch(0.97 0 0);
  --muted-foreground: oklch(0.52 0 0);
  --accent: oklch(0.97 0 0);
  --accent-foreground: oklch(0.205 0 0);
  --destructive: oklch(0.577 0.245 27.325);
  --destructive-foreground: oklch(0.985 0 0);
  --border: oklch(0.922 0 0);
  --input: oklch(0.922 0 0);
  --ring: oklch(0.708 0 0);
  --chart-1: oklch(0.87 0 0);
  --chart-2: oklch(0.7 0 0);
  --chart-3: oklch(0.55 0 0);
  --chart-4: oklch(0.4 0 0);
  --chart-5: oklch(0.27 0 0);
  --radius: 0.625rem;
  --sidebar: oklch(0.985 0 0);
  --sidebar-foreground: oklch(0.145 0 0);
  --sidebar-primary: oklch(0.205 0 0);
  --sidebar-primary-foreground: oklch(0.985 0 0);
  --sidebar-accent: oklch(0.97 0 0);
  --sidebar-accent-foreground: oklch(0.205 0 0);
  --sidebar-border: oklch(0.922 0 0);
  --sidebar-ring: oklch(0.708 0 0);
}

.dark {
  --background: oklch(0.145 0 0);
  --foreground: oklch(0.985 0 0);
  --card: oklch(0.205 0 0);
  --card-foreground: oklch(0.985 0 0);
  --popover: oklch(0.205 0 0);
  --popover-foreground: oklch(0.985 0 0);
  --primary: oklch(0.922 0 0);
  --primary-foreground: oklch(0.205 0 0);
  --secondary: oklch(0.269 0 0);
  --secondary-foreground: oklch(0.985 0 0);
  --muted: oklch(0.269 0 0);
  --muted-foreground: oklch(0.708 0 0);
  --accent: oklch(0.269 0 0);
  --accent-foreground: oklch(0.985 0 0);
  --destructive: oklch(0.704 0.191 22.216);
  --destructive-foreground: oklch(0.985 0 0);
  --border: oklch(1 0 0 / 10%);
  --input: oklch(1 0 0 / 15%);
  --ring: oklch(0.556 0 0);
  --chart-1: oklch(0.87 0 0);
  --chart-2: oklch(0.7 0 0);
  --chart-3: oklch(0.55 0 0);
  --chart-4: oklch(0.4 0 0);
  --chart-5: oklch(0.27 0 0);
  --sidebar: oklch(0.205 0 0);
  --sidebar-foreground: oklch(0.985 0 0);
  --sidebar-primary: oklch(0.922 0 0);
  --sidebar-primary-foreground: oklch(0.205 0 0);
  --sidebar-accent: oklch(0.269 0 0);
  --sidebar-accent-foreground: oklch(0.985 0 0);
  --sidebar-border: oklch(1 0 0 / 10%);
  --sidebar-ring: oklch(0.556 0 0);
}

/* v4 dropped the container's center, padding and screens options. */
@utility container {
  margin-inline: auto;
  padding-inline: 2rem;
  @variant 2xl {
    max-width: 1400px;
  }
}

@layer base {
  * {
    @apply border-border outline-ring/50;
  }

  body {
    @apply bg-background text-foreground font-sans antialiased;
  }
}
`;

const MAIN_TSX = `import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";

import "@fontsource/inter/400.css";
import "@fontsource/inter/500.css";
import "@fontsource/inter/600.css";
import "@fontsource/inter/700.css";
import "./index.css";

import App from "./App";
import { ErrorBoundary } from "./components/error-boundary";
import { Toaster } from "./components/ui/sonner";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ErrorBoundary>
      <BrowserRouter>
        <App />
        <Toaster />
      </BrowserRouter>
    </ErrorBoundary>
  </StrictMode>,
);
`;

const APP_TSX = `import { Route, Routes } from "react-router-dom";

function Home() {
  return (
    <main className="flex min-h-screen items-center justify-center">
      <h1 className="text-3xl font-semibold tracking-tight">App</h1>
    </main>
  );
}

export default function App() {
  return (
    <Routes>
      <Route path="/" element={<Home />} />
    </Routes>
  );
}
`;

// A render error would otherwise unmount the tree and leave a blank page (#335).
const ERROR_BOUNDARY_TSX = `import { Component, type ErrorInfo, type ReactNode } from "react";

// A flag, not \`error !== null\`: \`throw null\` must still show the card.
type State = { hasError: boolean; error?: unknown; componentStack?: string | null };

export class ErrorBoundary extends Component<{ children: ReactNode }, State> {
  state: State = { hasError: false };

  static getDerivedStateFromError(error: unknown): State {
    return { hasError: true, error };
  }

  // React 19 already reports caught errors with console.error, so don't log again.
  componentDidCatch(_error: unknown, info: ErrorInfo) {
    this.setState({ componentStack: info.componentStack });
  }

  render() {
    const { hasError, error, componentStack } = this.state;
    if (!hasError) return this.props.children;

    return (
      <div role="alert" className="flex min-h-screen items-center justify-center bg-background p-6">
        <div className="w-full max-w-lg rounded-xl border bg-card p-6 text-card-foreground shadow-sm">
          <h1 className="text-lg font-semibold">Something went wrong</h1>
          <p className="mt-2 break-words text-sm text-destructive">
            {error instanceof Error ? error.message : String(error)}
          </p>
          {import.meta.env.DEV && componentStack ? (
            <pre className="mt-4 max-h-64 overflow-auto rounded-md bg-muted p-3 text-xs text-muted-foreground">
              {componentStack.trim()}
            </pre>
          ) : null}
          <div className="mt-6 flex gap-2">
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="inline-flex min-h-11 min-w-11 items-center rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground hover:bg-primary/90"
            >
              Reload
            </button>
            <a
              href="/"
              className="inline-flex min-h-11 min-w-11 items-center rounded-md border px-4 text-sm font-medium hover:bg-accent hover:text-accent-foreground"
            >
              Go home
            </a>
          </div>
        </div>
      </div>
    );
  }
}
`;

export const UTILS_TS = `import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}
`;

/** Project-relative paths and contents, folders implied by the paths. */
export const VITE_REACT_STARTER: ReadonlyArray<{ path: string; content: string }> = [
  { path: "package.json", content: PACKAGE_JSON },
  { path: "vite.config.ts", content: VITE_CONFIG },
  { path: "eslint.config.js", content: ESLINT_CONFIG },
  { path: "tsconfig.json", content: TSCONFIG },
  { path: "tsconfig.app.json", content: TSCONFIG_APP },
  { path: "tsconfig.node.json", content: TSCONFIG_NODE },
  { path: "index.html", content: INDEX_HTML },
  { path: "components.json", content: COMPONENTS_JSON },
  { path: "src/vite-env.d.ts", content: '/// <reference types="vite/client" />\n' },
  { path: "src/index.css", content: INDEX_CSS },
  { path: "src/main.tsx", content: MAIN_TSX },
  { path: "src/App.tsx", content: APP_TSX },
  { path: "src/lib/utils.ts", content: UTILS_TS },
  { path: "src/components/error-boundary.tsx", content: ERROR_BOUNDARY_TSX },
  ...VITE_STARTER_UI,
];

/**
 * Files as seeded just before the UI components (#294), so scaffolding over an
 * old starter replaces only copies the user never changed. Older variants
 * (before the optimizeDeps list, the router or the error boundary) are kept:
 * at worst Vite re-optimizes once, and a main.tsx without <Toaster /> is named.
 */
export const PRE_UI_STARTER: Readonly<Record<string, string>> = {
  "vite.config.ts": VITE_CONFIG.replace(/^ {6}"(@radix-ui\/[^"]+|sonner)",\n/gm, "").replace(
    /resolve: \{\n {4}(alias: .*),\n {4}\/\/ One React.*\n {4}dedupe: .*\n {2}\},/,
    "resolve: { $1 },",
  ),
  "src/main.tsx": MAIN_TSX.replace('import { Toaster } from "./components/ui/sonner";\n', "").replace(
    "        <Toaster />\n",
    "",
  ),
};
