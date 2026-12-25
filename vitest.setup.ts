import { AI_PROVIDERS } from "./src/features/ai-providers/registry";

/** No test reaches a real AI provider: one that doesn't stub `fetch` finds it unreachable. */
const HOSTS = Object.values(AI_PROVIDERS).flatMap(({ baseUrl }) => (baseUrl ? [new URL(baseUrl).host] : []));
const realFetch = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  if (HOSTS.includes(new URL(input instanceof Request ? input.url : input, "http://localhost").host)) throw new TypeError("fetch failed");
  return realFetch(input, init);
};
