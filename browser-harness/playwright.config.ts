import { defineConfig, devices } from "@playwright/test";

const baseURL = "http://localhost:3123";
const browsers = { chromium: devices["Desktop Chrome"], webkit: devices["Desktop Safari"], firefox: devices["Desktop Firefox"] };
const sizes = { 1440: { width: 1440, height: 900 }, 390: { width: 390, height: 844 } };
const themes = ["light", "dark"] as const;

export default defineConfig({
  testDir: ".",
  outputDir: "./results",
  fullyParallel: true,
  forbidOnly: true,
  workers: 4,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: [["list"], ["github"]],
  use: { baseURL, screenshot: "only-on-failure" },
  projects: [
    ...Object.entries(browsers).flatMap(([browser, device]) =>
      Object.entries(sizes).flatMap(([size, viewport]) =>
        themes.map((colorScheme) => ({
          name: `${browser}-${size}-${colorScheme}`,
          use: { ...device, viewport, colorScheme },
        })),
      ),
    ),
    // A tablet, for the screens that were reviewed at this size.
    ...themes.map((colorScheme) => ({
      name: `chromium-768-${colorScheme}`,
      testMatch: "map.spec.ts",
      use: { ...browsers.chromium, viewport: { width: 768, height: 1024 }, colorScheme },
    })),
  ],
  // Made up: they only make the Slack settings and the agent machines show.
  webServer: { env: { SLACK_SIGNING_SECRET: "harness", AGENT_MACHINES: "true" }, command: "npx next start browser-harness -p 3123", cwd: "..", url: `${baseURL}/logo.svg` },
});
