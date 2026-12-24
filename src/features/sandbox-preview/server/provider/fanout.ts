import type { ProviderCooldown } from "./failover";
import { withDeadline } from "./helpers";
import { type AccountKey, accountKey, findProvider } from "./ids";
import type { AccountRef, ListedSandbox, ProviderId, SandboxMeta, SandboxProvider } from "./types";

type ListQuery = Parameters<SandboxProvider["list"]>[0];

/** How long a non-primary provider's list may take before the fan-out gives up on it. */
export const FALLBACK_LIST_TIMEOUT_MS = 5_000;

/** The providers that host new sandboxes (always our accounts) and the failover cooldown, as the registry has them. */
export interface FanoutHealth {
  primary: ProviderId;
  fallbacks: readonly ProviderId[];
  cooldown: ProviderCooldown;
}

/** The same for a boot on a user's account, which is then the primary. */
export type AccountHealth = Omit<FanoutHealth, "primary"> & { primary: AccountKey };

/**
 * What to do when a non-primary provider's list fails or times out. Either way it
 * goes into cooldown. "failing" skips it (kill, lookups). "cooling" skips a fallback
 * only if it was already cooling, so the cap fails closed until a failure is known;
 * a provider that hosts no new sandboxes is always skipped.
 */
export type FanoutPolicy = AccountHealth & { skip: "failing" | "cooling" };

/**
 * Lists on enabled providers, including those cooling down for creates. The primary
 * always fails closed; without a policy, so does every provider (today's behaviour).
 */
export async function listAll(providers: readonly SandboxProvider[], query: ListQuery, policy?: FanoutPolicy) {
  const lists = await Promise.all(providers.map(async (provider) => {
    const key = accountKey(provider.id, provider.account);
    const tag = (listed: ListedSandbox[]): (ListedSandbox & AccountRef)[] =>
      listed.map((sandbox) => ({ ...sandbox, provider: provider.id, account: provider.account }));
    if (!policy || key === policy.primary) return tag(await provider.list(query));
    // A shorter caller budget wins; 0 ("no deadline" to some adapters) does not.
    const requestTimeoutMs = Math.min(query.requestTimeoutMs || FALLBACK_LIST_TIMEOUT_MS, FALLBACK_LIST_TIMEOUT_MS);
    try {
      return tag(await withDeadline(provider.list({ ...query, requestTimeoutMs }), requestTimeoutMs, "list"));
    } catch (error) {
      const wasCooling = policy.cooldown.isCoolingDown(key);
      policy.cooldown.coolDown(key);
      const isFallback = provider.account === undefined && policy.fallbacks.includes(provider.id);
      if (policy.skip === "cooling" && !wasCooling && isFallback) throw error;
      // The id only: a provider's error text may echo request details.
      console.warn(`[sandbox-provider] Skipping ${key}: its list failed`);
      return [];
    }
  }));
  return lists.flat();
}

/**
 * Kills `listAll`'s sandboxes, each through the account that listed it; one no
 * provider here listed is left alone. The primary (every provider, without
 * health) fails closed. A non-primary kill is bounded like its list and, when
 * it fails, cooled and skipped: that sandbox expires on its own timeout.
 * Resolves with whether each one was killed. `what` names it in the warning.
 */
export async function killListed(
  providers: readonly SandboxProvider[],
  listed: readonly (AccountRef & { id: string })[],
  health: AccountHealth | undefined,
  what: string,
) {
  return Promise.all(listed.map(async ({ provider, account, id }) => {
    const target = findProvider(providers, { provider, account });
    if (!target) return false;
    const key = accountKey(provider, account);
    if (!health || key === health.primary) {
      await target.kill(id);
      return true;
    }
    try {
      await withDeadline(target.kill(id, { requestTimeoutMs: FALLBACK_LIST_TIMEOUT_MS }), FALLBACK_LIST_TIMEOUT_MS, "kill");
      return true;
    } catch {
      health.cooldown.coolDown(key);
      console.warn(`[sandbox-provider] Could not kill a ${key} ${what}; it expires on its timeout`);
      return false;
    }
  }));
}

export async function countLive(providers: readonly SandboxProvider[], metadata: SandboxMeta, policy?: FanoutPolicy) {
  return (await listAll(providers, { metadata }, policy)).length;
}
