import { afterEach, expect, it, vi } from "vitest";

import { expoGoUrl } from "./open-on-phone-popover";

afterEach(() => vi.unstubAllEnvs());

it("offers Expo Go only for a running Expo preview while phones are on (#345)", () => {
  const url = "https://4000-abc.e2b.app";
  expect(expoGoUrl("expo", url)).toBeNull();
  vi.stubEnv("SHOW_EXPO_PHONE", "true");
  expect(expoGoUrl("expo", url)).toBe("exps://4000-abc.e2b.app");
  expect(expoGoUrl("vite", url)).toBeNull();
  expect(expoGoUrl("expo", null)).toBeNull();
});
