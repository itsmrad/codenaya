import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseEnv } from "node:util";

import { readDodoConfig, type DodoDeployment } from "../src/features/billing/server/dodo-config";

// Billing preflight (docs/billing-rollout.md). Prints variable names and statuses only: never a value,
// an argument or an error message. No network calls.
type Env = Readonly<Record<string, string | undefined>>;
type Consumer = "next" | "convex-receiver" | "convex-reconciler";
type Report = { lines: string[]; failures: number };

const DEPLOYMENTS: readonly string[] = ["development", "preview", "staging", "production"] satisfies DodoDeployment[];
const TOP_UPS_FLAG = "CODENAYA_BILLING_TOP_UPS_ENABLED";
const TOP_UP_PRODUCT = "DODO_PAYMENTS_TOP_UP_PRODUCT_ID";
const SHARED = ["CODENAYA_DEPLOYMENT", "DODO_PAYMENTS_ENVIRONMENT", "DODO_PAYMENTS_BUSINESS_ID"];
const FORBIDDEN = ["DODO_PAYMENTS_BASE_URL", "DODO_PAYMENTS_API_BASE_URL"];

/** The variable names each runtime needs. `readDodoConfig` decides whether a value is acceptable. */
export const BILLING_MANIFEST: Record<Consumer, {
  read: (deployment: DodoDeployment, env: Env) => object | null;
  required: readonly string[];
  optional: readonly string[];
}> = {
  next: {
    read: (deployment, env) => readDodoConfig("next", deployment, env),
    required: [
      ...SHARED, "CODENAYA_BILLING_ENABLED", "CREDIT_LIMITS_ENFORCED", "DODO_PAYMENTS_API_KEY",
      "DODO_PAYMENTS_PRO_PRODUCT_ID", "NEXT_PUBLIC_APP_URL", "DODO_PAYMENTS_RETURN_URL",
    ],
    optional: ["DODO_PAYMENTS_BRAND_ID", TOP_UPS_FLAG],
  },
  "convex-receiver": {
    read: (deployment, env) => readDodoConfig("convex-receiver", deployment, env),
    required: [...SHARED, "DODO_PAYMENTS_WEBHOOK_KEY"],
    optional: ["DODO_PAYMENTS_WEBHOOK_KEY_PREVIOUS"],
  },
  "convex-reconciler": {
    read: (deployment, env) => readDodoConfig("convex-reconciler", deployment, env),
    required: [...SHARED, "DODO_PAYMENTS_API_KEY", "DODO_PAYMENTS_PRO_PRODUCT_ID"],
    optional: [TOP_UP_PRODUCT],
  },
};

/** Synthetic values every consumer accepts, so one real value can be tried at a time. */
function sampleEnv(deployment: DodoDeployment, topUps: boolean): Record<string, string | undefined> {
  const origin = deployment === "production" ? "https://www.codenaya.tech" : "http://localhost:3000";
  return {
    CODENAYA_BILLING_ENABLED: "true",
    CREDIT_LIMITS_ENFORCED: "true",
    DODO_PAYMENTS_ENVIRONMENT: deployment === "production" ? "live_mode" : "test_mode",
    DODO_PAYMENTS_BUSINESS_ID: "sample",
    DODO_PAYMENTS_API_KEY: "sample",
    DODO_PAYMENTS_WEBHOOK_KEY: "sample",
    DODO_PAYMENTS_PRO_PRODUCT_ID: "sample",
    NEXT_PUBLIC_APP_URL: origin,
    DODO_PAYMENTS_RETURN_URL: `${origin}/settings/billing/return`,
    ...(topUps ? { [TOP_UPS_FLAG]: "true", [TOP_UP_PRODUCT]: "sample" } : {}),
  };
}

export function checkRuntime(consumer: Consumer, deployment: DodoDeployment, env: Env): Report {
  const { read, required, optional } = BILLING_MANIFEST[consumer];
  const topUps = consumer === "next" && env[TOP_UPS_FLAG] === "true";
  const sample = sampleEnv(deployment, topUps);
  // "null" = refused, or (Next) checkout disabled.
  const outcome = (values: Env) => {
    try {
      return JSON.stringify(read(deployment, values));
    } catch {
      return "null";
    }
  };
  const statusOf = (name: string) => {
    const value = env[name]?.trim();
    if (!value) return "missing";
    if (name === "CODENAYA_DEPLOYMENT") return env[name] === deployment ? "ok" : "invalid";
    // Any other value silently reads as off.
    if (name === TOP_UPS_FLAG) return ["true", "false"].includes(env[name] ?? "") ? "ok" : "invalid";
    const probe = { ...sample, [name]: env[name] };
    // The two URLs are only valid as a pair.
    if (name === "NEXT_PUBLIC_APP_URL") probe.DODO_PAYMENTS_RETURN_URL = `${value}/settings/billing/return`;
    if (name === "DODO_PAYMENTS_RETURN_URL") probe.NEXT_PUBLIC_APP_URL = env.NEXT_PUBLIC_APP_URL;
    // An optional placeholder is ignored by the config, so it changes nothing.
    if (optional.includes(name)) return outcome(probe) === outcome(sample) ? "missing" : "ok";
    return outcome(probe) === "null" ? "invalid" : "ok";
  };

  const lines: string[] = [];
  let failures = 0;
  for (const name of [...required, ...(topUps ? [TOP_UP_PRODUCT] : [])]) {
    const status = statusOf(name);
    if (status !== "ok") failures++;
    lines.push(`${name}: ${status}`);
  }
  for (const name of optional) {
    const status = statusOf(name);
    if (status === "invalid") failures++;
    lines.push(`${name}: ${status} (optional)`);
  }
  for (const name of FORBIDDEN.filter((name) => env[name])) {
    failures++;
    lines.push(`${name}: invalid (must be unset)`);
  }
  // The real config has the last word, whatever the per-name lines say.
  if (!failures && outcome(env) === "null") {
    failures++;
    lines.push("configuration as a whole: invalid");
  }
  return { lines, failures };
}

/** What Next sells must be what Convex settles. A name absent on either side is a mismatch. */
export function compareRuntimes(next: Env, convex: Env): Report {
  const names = [
    "DODO_PAYMENTS_ENVIRONMENT", "DODO_PAYMENTS_BUSINESS_ID", "DODO_PAYMENTS_PRO_PRODUCT_ID",
    ...(next[TOP_UPS_FLAG] === "true" ? [TOP_UP_PRODUCT] : []),
  ];
  const mismatched = names.filter((name) => !next[name]?.trim() || next[name]?.trim() !== convex[name]?.trim());
  return {
    lines: names.map((name) => `${name} (next and convex): ${mismatched.includes(name) ? "mismatch" : "match"}`),
    failures: mismatched.length,
  };
}

const USAGE = "Usage: check-billing-config.ts <development|preview|staging|production> " +
  "<next|convex-receiver|convex-reconciler> [--convex-env <dotenv path>]";
const isDeployment = (value: string): value is DodoDeployment => DEPLOYMENTS.includes(value);
const isConsumer = (value: string): value is Consumer => Object.hasOwn(BILLING_MANIFEST, value);

/** `--convex-env` is the Convex deployment's env: checked itself for a Convex consumer, compared with `env` for Next. */
export function billingPreflight(args: string[], env: Env): Report {
  const [deployment, consumer, option, path, ...rest] = args;
  if (!isDeployment(deployment) || !isConsumer(consumer) || rest.length ||
    (option !== undefined && (option !== "--convex-env" || !path))) {
    return { lines: [USAGE], failures: 1 };
  }
  let convexEnv: Env | undefined;
  if (path) {
    try {
      convexEnv = parseEnv(readFileSync(path, "utf8"));
    } catch {
      return { lines: ["--convex-env: could not be read"], failures: 1 };
    }
  }
  const reports = [checkRuntime(consumer, deployment, consumer === "next" ? env : convexEnv ?? env)];
  if (consumer === "next" && convexEnv) reports.push(compareRuntimes(env, convexEnv));
  const failures = reports.reduce((sum, report) => sum + report.failures, 0);
  return { lines: [`Billing preflight (${consumer}): ${failures} failures.`, ...reports.flatMap(({ lines }) => lines)], failures };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { lines, failures } = billingPreflight(process.argv.slice(2), process.env);
  console.log(lines.join("\n"));
  process.exitCode = failures ? 1 : 0;
}
