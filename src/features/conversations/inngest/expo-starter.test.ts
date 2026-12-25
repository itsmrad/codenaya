import { satisfies, valid } from "semver";
import { afterEach, describe, expect, it, vi } from "vitest";

import { STARTER_TEMPLATES } from "@/features/templates/templates";
import { hasStarterPage } from "@/features/sandbox-preview/utils/file-tree";
import { detectFrameworkFromFiles } from "@/features/sandbox-preview/utils/dev-command";
import { detectFramework } from "@/features/sandbox-preview/utils/framework";
import { missingReferencedFiles, undeclaredPackages, unresolvedImports } from "@/features/sandbox-preview/utils/missing-references";

import { EXPO_STARTER, wantsExpo } from "./expo-starter";
import { promptFramework } from "./starter-only";
import { checkPackageVersions } from "./tools/package-versions";

const files = [...EXPO_STARTER];
const pkg = JSON.parse(files.find(({ path }) => path === "package.json")!.content);

afterEach(() => vi.unstubAllEnvs());

describe("Expo starter", () => {
  it("is complete: every file and package it names is there", () => {
    expect(missingReferencedFiles(files)).toEqual([]);
    expect(undeclaredPackages(files)).toEqual([]);
    expect(unresolvedImports(files)).toEqual([]);
    expect(pkg.main).toBe("expo-router/entry");
    for (const version of Object.values({ ...pkg.dependencies, ...pkg.devDependencies })) expect(valid(version as string)).toBe(version);
  });

  it("pins what Expo SDK 58 was tested with", () => {
    // From expo@58.1.5's bundledNativeModules.json.
    const ranges = {
      "@expo/vector-icons": "^15.0.2", "expo-constants": "~58.0.16", "expo-font": "~58.0.12", "expo-linking": "~58.0.18",
      "expo-router": "~58.1.2", "expo-status-bar": "~58.0.6", react: "19.3.0", "react-dom": "19.3.0", "react-native": "0.88.2",
      "react-native-safe-area-context": "~5.11.1", "react-native-screens": "~4.31.0", "react-native-web": "~0.21.4",
    };
    expect(Object.keys(pkg.dependencies).sort()).toEqual(["expo", ...Object.keys(ranges)].sort());
    for (const [name, range] of Object.entries(ranges)) expect(satisfies(pkg.dependencies[name], range), name).toBe(true);
  });

  it("is recognised as Expo, with and without its package.json read", () => {
    expect(detectFrameworkFromFiles(files)).toBe("expo");
    expect(detectFramework(files.map(({ path }) => path))).toBe("expo");
    expect(hasStarterPage(files)).toBe(true);
  });

  it("keeps Expo's own versions when the agent writes package.json", () => {
    const content = JSON.stringify(pkg);
    expect(checkPackageVersions("package.json", content)).toEqual({ content, note: "" });
  });
});

describe("wantsExpo", () => {
  it.each([
    "Build a mobile app for tracking habits",
    "Build me an iOS app that tracks my water",
    "make an iPhone and Android app for a bakery",
    "I want a simple phone app to split bills",
    "An Android app for field checklists",
    "Create an app for iOS with a dashboard",
    "A habit tracker for iOS and Android",
    "Build a mobile banking app",
    "Build a recipe app with React Native",
    "Use Expo Router for a notes app",
    "Build a todo app with Expo",
  ])("is a phone app: %s", (prompt) => expect(wantsExpo(prompt)).toBe(true));

  it.each([
    "Build a todo app",
    "Build a mobile-friendly site for a bakery",
    "Landing page for my iOS app",
    "Create an admin panel for our mobile app",
    "A website for a phone repair shop",
    "Build a web app that works on iPhone and Android",
    "Build a store that sells phones",
    "Build a forum for Android app developers",
    "Build a shop like a mobile app store",
    "Make the dashboard look good on mobile",
    "A schedule for the art expo in Berlin",
    "Use Vite for a mobile app",
    ...STARTER_TEMPLATES.map(({ prompt }) => prompt),
  ])("is no phone app: %s", (prompt) => expect(wantsExpo(prompt)).toBe(false));
});

describe("EXPO_ENABLED", () => {
  it.each([[undefined, "vite"], ["false", "vite"], ["1", "vite"], ["true", "expo"]])("%s starts a phone request on %s", (value, framework) => {
    vi.stubEnv("EXPO_ENABLED", value);
    expect(promptFramework("Build a mobile app for tracking habits")).toBe(framework);
    expect(promptFramework("Build a dashboard")).toBe("vite");
    expect(promptFramework("Use Next.js for a mobile app")).toBe("next");
  });
});
