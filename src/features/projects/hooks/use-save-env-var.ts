import ky, { HTTPError } from "ky";

import { publicValueSecretRule } from "@/features/integrations/credential-guard";
import { classifyEnvKey } from "@/features/integrations/env-keys";
import { useSetPublicEnvVar } from "@/features/integrations/hooks/use-integrations";
import { convexErrorMessage } from "@/lib/convex-error";
import { SERVER_ROUTE_TIMEOUT_MS } from "@/lib/request-timeouts";

import type { Id } from "../../../../convex/_generated/dataModel";

const PUBLIC_VALUE_WARNING = "This looks like a secret key and would be published in the browser bundle. Use a name without a public prefix.";

/** Saves one variable: a public one goes straight to Convex, a secret is sealed by the server first. */
export const useSaveEnvVar = (projectId: Id<"projects">) => {
  const setPublicEnvVar = useSetPublicEnvVar();
  return async (key: string, value: string) => {
    if (classifyEnvKey(key) === "public") {
      await setPublicEnvVar({ projectId, key, value });
      return;
    }
    await ky.post("/api/env-vars", {
      json: { projectId, key, value },
      timeout: SERVER_ROUTE_TIMEOUT_MS,
    });
  };
};

export function publicSecretError(key: string, value: string): string | undefined {
  return classifyEnvKey(key) === "public" && publicValueSecretRule(value)
    ? PUBLIC_VALUE_WARNING
    : undefined;
}

export async function saveErrorMessage(error: unknown, key: string): Promise<string> {
  // A public variable is refused by Convex itself, a secret by the route.
  let message = convexErrorMessage(error, `Unable to save ${key}`);
  if (error instanceof HTTPError) {
    const body = await error.response
      .json<{ error?: string }>()
      .catch(() => undefined);
    if (body?.error) message = body.error;
  }
  return message;
}
