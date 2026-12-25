import { defineConfig } from "@playwright/test";

export default defineConfig({ testDir: ".", testMatch: "perf.spec.ts", outputDir: "./results", workers: 1, retries: 0, timeout: 600_000, reporter: [["list"]] });
