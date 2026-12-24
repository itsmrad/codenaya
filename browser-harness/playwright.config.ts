import { defineConfig, devices } from "@playwright/test";

const baseURL = "http://localhost:3123";
const browsers = {
  // Playwright hides Chromium's scrollbars, which take room on Windows and Linux.
  chromium: { ...devices["Desktop Chrome"], launchOptions: { ignoreDefaultArgs: ["--hide-scrollbars"] } },
  webkit: devices["Desktop Safari"],
  firefox: devices["Desktop Firefox"],
};
const sizes = { 1440: { width: 1440, height: 900 }, 390: { width: 390, height: 844 } };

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
  projects: Object.entries(browsers).flatMap(([browser, device]) =>
    Object.entries(sizes).flatMap(([size, viewport]) =>
      (["light", "dark"] as const).map((colorScheme) => ({
        name: `${browser}-${size}-${colorScheme}`,
        use: { ...device, viewport, colorScheme },
      })),
    ),
  ),
  webServer: { command: "npx next start browser-harness -p 3123", cwd: "..", url: `${baseURL}/logo.svg` },
});
