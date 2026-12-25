/**
 * Off unless EXPO_ENABLED is "true": then nothing starts a phone app, and a phone request gets
 * a web app as before. Read per call, never at import time.
 */
export const expoEnabled = () => process.env.EXPO_ENABLED === "true";

/** Opening an Expo preview in Expo Go has a switch of its own, until it was tried with a real phone. */
export const expoPhoneEnabled = () => expoEnabled() && process.env.EXPO_PHONE_ENABLED === "true";

const PLATFORM = String.raw`(?:ios|iphone|ipad|android|mobile)`;
const PLATFORMS = String.raw`${PLATFORM}(?:\s*(?:,|/|&|\+|and|or)\s*${PLATFORM})*`;
/** What "a phone app ..." is about when the app itself isn't what to build. */
const NOT_THE_APP = String.raw`(?![\s-]+(?:users?|owners?|developers?|development|agency|stores?|shops?|repairs?|reviews?|icons?|mock-?ups?|screenshots?|back-?end|api)\b)`;
/** From the start of a sentence to the thing to build: "Build me a simple ...", never "... for my ...". */
const TO_BUILD = String.raw`(?:^|[.!?\n]|\b(?:build|make|create|develop|design|write|code|generate|want|need|start)\b)(?:(?!\b(?:for|about|of|like|that|which|to|with)\b)[^.!?\n]){0,60}?`;

const PHONE_APP = [
  String.raw`${TO_BUILD}\b(?:${PLATFORMS}(?:\s+\w+)?|phone)\s+app(?:lication)?s?\b${NOT_THE_APP}`,
  String.raw`${TO_BUILD}\bapp(?:lication)?\s+(?:for|on)\s+(?:my\s+|the\s+|an?\s+)?(?:${PLATFORMS}|phones?)\b${NOT_THE_APP}`,
  String.raw`\bfor\s+(?:both\s+)?(?:ios|iphone)\s*(?:and|&|/|,)\s*android\b${NOT_THE_APP}`,
  String.raw`\bfor\s+(?:both\s+)?android\s*(?:and|&|/|,)\s*(?:ios|iphone)\b${NOT_THE_APP}`,
  String.raw`${TO_BUILD}\b(?:react[\s-]native|expo)\s+(?:\w+\s+)?(?:app|project)\b${NOT_THE_APP}`,
  String.raw`\b(?:with|using|use|in)\s+(?:react[\s-]native|expo\s+(?:router|go|sdk))\b`,
  String.raw`\b(?:with|using|use)\s+expo\b(?!\s+\d)`,
].map((source) => new RegExp(source, "i"));

/** Any of these and the request is for the web, whatever else it names. */
const WEB = /\bweb[\s-]?(?:sites?|pages?|apps?)\b|\b(?:landing|home)[\s-]?pages?\b|\b(?:pwa|vite|chrome extension)\b|\bmobile[\s-](?:friendly|first|responsive|optimi[sz]ed)\b/i;

/**
 * Whether a request clearly asks for a phone app. Unsure means no: the web app it then gets is
 * what every request got before.
 */
export const wantsExpo = (prompt: string): boolean => !WEB.test(prompt) && PHONE_APP.some((pattern) => pattern.test(prompt));

/**
 * The versions Expo SDK 58 was tested with, for modules an app often adds: expo@58.1.5's
 * bundledNativeModules.json (npm, 2026-12-25). Move them together with the starter's pins.
 */
const EXPO_MODULES = {
  "@react-native-async-storage/async-storage": "2.2.0",
  "expo-audio": "~58.0.12",
  "expo-blur": "~58.0.7",
  "expo-camera": "~58.0.15",
  "expo-clipboard": "~58.0.4",
  "expo-haptics": "~58.0.8",
  "expo-image": "~58.0.19",
  "expo-image-picker": "~58.0.10",
  "expo-linear-gradient": "~58.0.4",
  "expo-location": "~58.0.24",
  "expo-secure-store": "~58.0.4",
  "expo-sqlite": "~58.0.20",
  "react-native-gesture-handler": "~3.3.0",
  "react-native-reanimated": "4.7.1",
  "react-native-svg": "15.16.0",
  "react-native-worklets": "0.13.3",
};

export const EXPO_MODULES_LINE = Object.entries(EXPO_MODULES).map(([name, range]) => `${name}@${range}`).join(", ");

const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;

/** Expo (managed, no native folders) with Expo Router, the smallest app that runs on the web, iOS and Android. */
export const EXPO_STARTER: ReadonlyArray<{ path: string; content: string }> = [
  {
    path: "package.json",
    content: json({
      name: "app",
      private: true,
      version: "1.0.0",
      main: "expo-router/entry",
      scripts: {
        dev: "expo start --web",
        start: "expo start",
        build: "expo export --platform web",
      },
      // Exact pins inside the ranges of expo@58.1.5's bundledNativeModules.json (npm, 2026-12-25).
      dependencies: {
        "@expo/vector-icons": "15.1.1",
        expo: "58.1.5",
        "expo-constants": "58.0.16",
        "expo-font": "58.0.12",
        "expo-linking": "58.0.18",
        "expo-router": "58.1.2",
        "expo-status-bar": "58.0.6",
        react: "19.3.0",
        "react-dom": "19.3.0",
        "react-native": "0.88.2",
        "react-native-safe-area-context": "5.11.1",
        "react-native-screens": "4.31.0",
        "react-native-web": "0.21.4",
      },
      devDependencies: { "@types/react": "19.3.0", typescript: "6.0.3" },
    }),
  },
  {
    path: "app.json",
    content: json({
      expo: {
        name: "App",
        slug: "app",
        scheme: "app",
        version: "1.0.0",
        orientation: "portrait",
        userInterfaceStyle: "automatic",
        web: { output: "single" },
        plugins: ["expo-router"],
      },
    }),
  },
  {
    path: "tsconfig.json",
    content: json({
      extends: "expo/tsconfig.base",
      compilerOptions: { strict: true, paths: { "@/*": ["./src/*"] } },
      include: ["**/*.ts", "**/*.tsx", ".expo/types/**/*.ts", "expo-env.d.ts"],
    }),
  },
  {
    // Expo writes this file on its first start; committed so tsc has the types before that.
    path: "expo-env.d.ts",
    content: `/// <reference types="expo/types" />\n`,
  },
  {
    path: "src/theme.ts",
    content: `import { useColorScheme } from "react-native";

const light = { background: "#ffffff", surface: "#f4f4f5", border: "#e4e4e7", text: "#18181b", muted: "#52525b", primary: "#18181b", onPrimary: "#ffffff" };
const dark: typeof light = { background: "#0a0a0a", surface: "#18181b", border: "#27272a", text: "#fafafa", muted: "#a1a1aa", primary: "#fafafa", onPrimary: "#18181b" };

export const spacing = { xs: 4, sm: 8, md: 16, lg: 24, xl: 32 };

/** The colors of the phone's light or dark mode. */
export const useColors = () => (useColorScheme() === "dark" ? dark : light);
`,
  },
  {
    path: "src/app/_layout.tsx",
    content: `import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";

import { useColors } from "@/theme";

// Shown in place of a screen that throws.
export { ErrorBoundary } from "expo-router";

export default function RootLayout() {
  const colors = useColors();
  return (
    <>
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.background } }} />
      <StatusBar style="auto" />
    </>
  );
}
`,
  },
  {
    path: "src/app/index.tsx",
    content: `import { StyleSheet, Text } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { useColors } from "@/theme";

export default function Home() {
  const colors = useColors();
  return (
    <SafeAreaView style={[styles.screen, { backgroundColor: colors.background }]}>
      <Text accessibilityRole="header" style={[styles.starterTitle, { color: colors.text }]}>App</Text>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, alignItems: "center", justifyContent: "center" },
  starterTitle: { fontSize: 30, fontWeight: "600" },
});
`,
  },
];
