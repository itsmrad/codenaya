import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import { BILLING_MANIFEST, billingPreflight, checkRuntime, compareRuntimes } from "./check-billing-config";

const nextEnv = {
  CODENAYA_DEPLOYMENT: "development",
  CODENAYA_BILLING_ENABLED: "true",
  CREDIT_LIMITS_ENFORCED: "true",
  DODO_PAYMENTS_ENVIRONMENT: "test_mode",
  DODO_PAYMENTS_BUSINESS_ID: "synthetic-business",
  DODO_PAYMENTS_API_KEY: "synthetic-next-key",
  DODO_PAYMENTS_PRO_PRODUCT_ID: "synthetic-pro",
  NEXT_PUBLIC_APP_URL: "https://synthetic-origin.test",
  DODO_PAYMENTS_RETURN_URL: "https://synthetic-origin.test/settings/billing/return",
};
const convexEnv = {
  CODENAYA_DEPLOYMENT: "development",
  DODO_PAYMENTS_ENVIRONMENT: "test_mode",
  DODO_PAYMENTS_BUSINESS_ID: "synthetic-business",
  DODO_PAYMENTS_API_KEY: "synthetic-convex-key",
  DODO_PAYMENTS_WEBHOOK_KEY: "synthetic-signing-key",
  DODO_PAYMENTS_PRO_PRODUCT_ID: "synthetic-pro",
};
const production = {
  CODENAYA_DEPLOYMENT: "production",
  DODO_PAYMENTS_ENVIRONMENT: "live_mode",
  NEXT_PUBLIC_APP_URL: "https://www.codenaya.tech",
  DODO_PAYMENTS_RETURN_URL: "https://www.codenaya.tech/settings/billing/return",
};
const topUps = { CODENAYA_BILLING_TOP_UPS_ENABLED: "true", DODO_PAYMENTS_TOP_UP_PRODUCT_ID: "synthetic-top-up" };
const consumers = ["next", "convex-receiver", "convex-reconciler"] as const;
const envFor = (consumer: (typeof consumers)[number]) => (consumer === "next" ? nextEnv : convexEnv);

let dir: string | undefined;
const envFile = (env: Record<string, string>) => {
  dir = mkdtempSync(join(tmpdir(), "billing-preflight-"));
  const path = join(dir, "convex.env");
  writeFileSync(path, Object.entries(env).map(([name, value]) => `${name}=${value}`).join("\n"));
  return path;
};

afterEach(() => {
  if (dir) rmSync(dir, { recursive: true });
  dir = undefined;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("checkRuntime", () => {
  it.each(consumers)("passes a complete %s environment in test and live mode", (consumer) => {
    expect(checkRuntime(consumer, "development", envFor(consumer)).failures).toBe(0);
    expect(checkRuntime(consumer, "production", { ...envFor(consumer), ...production }).failures).toBe(0);
  });

  for (const consumer of consumers) {
    it.each([...BILLING_MANIFEST[consumer].required])(`names %s when ${consumer} lacks it or holds a placeholder`, (name) => {
      const missing = checkRuntime(consumer, "development", { ...envFor(consumer), [name]: " " });
      expect(missing.lines).toContain(`${name}: missing`);
      expect(missing.failures).toBeGreaterThan(0);
      const placeholder = checkRuntime(consumer, "development", { ...envFor(consumer), [name]: "PLACEHOLDER_VALUE" });
      expect(placeholder.lines).toContain(`${name}: invalid`);
      expect(placeholder.failures).toBeGreaterThan(0);
    });

    it(`reports every missing ${consumer} variable at once`, () => {
      expect(checkRuntime(consumer, "production", {}).failures).toBe(BILLING_MANIFEST[consumer].required.length);
    });

    it(`rejects the other mode, another deployment and base URL overrides for ${consumer}`, () => {
      const env = envFor(consumer);
      expect(checkRuntime(consumer, "development", { ...env, DODO_PAYMENTS_ENVIRONMENT: "live_mode" }).lines)
        .toContain("DODO_PAYMENTS_ENVIRONMENT: invalid");
      expect(checkRuntime(consumer, "staging", env).lines).toContain("CODENAYA_DEPLOYMENT: invalid");
      const override = checkRuntime(consumer, "development", { ...env, DODO_PAYMENTS_BASE_URL: "https://synthetic.test" });
      expect(override).toMatchObject({ failures: 1 });
      expect(override.lines).toContain("DODO_PAYMENTS_BASE_URL: invalid (must be unset)");
    });
  }

  it("flags only the disabled flag while checkout is off", () => {
    const report = checkRuntime("next", "development", { ...nextEnv, CODENAYA_BILLING_ENABLED: "false" });
    expect(report.failures).toBe(1);
    expect(report.lines).toContain("CODENAYA_BILLING_ENABLED: invalid");
  });

  it("tells a bad return URL from a bad app origin", () => {
    const badReturn = checkRuntime("next", "development", { ...nextEnv, DODO_PAYMENTS_RETURN_URL: "https://synthetic-origin.test/other" });
    expect(badReturn.lines).toContain("NEXT_PUBLIC_APP_URL: ok");
    expect(badReturn.lines).toContain("DODO_PAYMENTS_RETURN_URL: invalid");
    expect(checkRuntime("next", "production", nextEnv).lines).toContain("NEXT_PUBLIC_APP_URL: invalid");
  });

  it("requires the top-up product only when top-ups are on, and rejects a mistyped flag", () => {
    expect(checkRuntime("next", "development", { ...nextEnv, ...topUps }).failures).toBe(0);
    const noProduct = checkRuntime("next", "development", { ...nextEnv, CODENAYA_BILLING_TOP_UPS_ENABLED: "true" });
    expect(noProduct).toMatchObject({ failures: 1 });
    expect(noProduct.lines).toContain("DODO_PAYMENTS_TOP_UP_PRODUCT_ID: missing");
    expect(checkRuntime("next", "development", { ...nextEnv, CODENAYA_BILLING_TOP_UPS_ENABLED: "false" }).failures).toBe(0);
    expect(checkRuntime("next", "development", { ...nextEnv, CODENAYA_BILLING_TOP_UPS_ENABLED: "TRUE" }).lines)
      .toContain("CODENAYA_BILLING_TOP_UPS_ENABLED: invalid (optional)");
  });

  it("reports an optional placeholder as missing without failing", () => {
    const name = "DODO_PAYMENTS_WEBHOOK_KEY_PREVIOUS";
    const placeholder = checkRuntime("convex-receiver", "development", { ...convexEnv, [name]: "PLACEHOLDER_KEY" });
    expect(placeholder.failures).toBe(0);
    expect(placeholder.lines).toContain(`${name}: missing (optional)`);
    expect(checkRuntime("convex-receiver", "development", { ...convexEnv, [name]: "synthetic-old-key" }).lines)
      .toContain(`${name}: ok (optional)`);
  });
});

describe("compareRuntimes", () => {
  it("matches equal runtimes and fails each differing or absent name", () => {
    expect(compareRuntimes(nextEnv, convexEnv).failures).toBe(0);
    for (const name of ["DODO_PAYMENTS_ENVIRONMENT", "DODO_PAYMENTS_BUSINESS_ID", "DODO_PAYMENTS_PRO_PRODUCT_ID"]) {
      expect(compareRuntimes(nextEnv, { ...convexEnv, [name]: "synthetic-other" })).toMatchObject({ failures: 1 });
      expect(compareRuntimes({ ...nextEnv, [name]: undefined }, { ...convexEnv, [name]: undefined }).lines)
        .toContain(`${name} (next and convex): mismatch`);
    }
  });

  it("compares the top-up product only when Next sells it", () => {
    expect(compareRuntimes(nextEnv, { ...convexEnv, DODO_PAYMENTS_TOP_UP_PRODUCT_ID: "synthetic-top-up" }).failures).toBe(0);
    expect(compareRuntimes({ ...nextEnv, ...topUps }, convexEnv).failures).toBe(1);
  });
});

describe("billingPreflight", () => {
  it("checks a Convex consumer from the file, and Next against it", () => {
    const path = envFile(convexEnv);
    expect(billingPreflight(["development", "convex-receiver", "--convex-env", path], {}).failures).toBe(0);
    const next = billingPreflight(["development", "next", "--convex-env", path], nextEnv);
    expect(next.failures).toBe(0);
    expect(next.lines).toContain("DODO_PAYMENTS_PRO_PRODUCT_ID (next and convex): match");
  });

  it.each([
    [[]], [["synthetic-argument", "next"]], [["production"]], [["production", "toString"]],
    [["production", "next", "--synthetic-argument"]], [["production", "next", "--convex-env"]],
    [["production", "next", "--convex-env", "/synthetic-argument"]],
    [["production", "next", "--convex-env", "a", "synthetic-argument"]],
  ])("fails bad arguments without echoing them (%j)", (args) => {
    const report = billingPreflight(args, nextEnv);
    expect(report.failures).toBe(1);
    expect(report.lines.join("\n")).not.toContain("synthetic-argument");
  });

  it("never outputs, logs or sends a configured value, on success or failure", () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    const logs = [vi.spyOn(console, "log"), vi.spyOn(console, "warn"), vi.spyOn(console, "error")];
    const next = { ...nextEnv, ...topUps, DODO_PAYMENTS_BRAND_ID: "synthetic-brand" };
    const convex = { ...convexEnv, ...topUps, DODO_PAYMENTS_WEBHOOK_KEY_PREVIOUS: "synthetic-old-key" };
    // Every value refused somewhere: wrong mode, bad URLs, mistyped flags, overrides, mismatched products.
    const broken = (env: Record<string, string>) => ({
      ...Object.fromEntries(Object.entries(env).map(([name, value]) => [name, `synthetic-broken ${value}`])),
      DODO_PAYMENTS_BASE_URL: "https://synthetic-user:synthetic-password@synthetic.test",
    });
    let runs = 0;
    for (const [nextValues, convexValues] of [[next, convex], [broken(next), convex], [next, broken(convex)]]) {
      const path = envFile(convexValues);
      for (const consumer of consumers) {
        const output = billingPreflight(["development", consumer, "--convex-env", path], nextValues).lines.join("\n");
        expect(output).toContain("DODO_PAYMENTS_BUSINESS_ID");
        for (const value of [...Object.values(nextValues), ...Object.values(convexValues)]) expect(output).not.toContain(value);
        expect(output).not.toContain("synthetic");
        runs++;
      }
      rmSync(dir!, { recursive: true });
      dir = undefined;
    }
    expect(runs).toBe(9);
    for (const log of logs) expect(log).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

it("docs/billing-rollout.md lists every name the preflight checks", () => {
  const doc = readFileSync("docs/billing-rollout.md", "utf8");
  for (const { required, optional } of Object.values(BILLING_MANIFEST)) {
    for (const name of [...required, ...optional]) expect(doc).toContain(`\`${name}\``);
  }
});
