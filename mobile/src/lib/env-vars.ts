import { postApi } from "./http";
import { classifyEnvKey } from "./shared";

type SetPublic = (args: { key: string; value: string }) => Promise<unknown>;

/**
 * Saves one variable, as the web does: a public one goes straight to Convex, a
 * secret is sealed by the web's route. Returns why it was refused, or nothing.
 */
export async function saveEnvVar(
  { projectId, key, value }: { projectId: string; key: string; value: string },
  setPublic: SetPublic,
  getToken: () => Promise<string | null>,
): Promise<string | undefined> {
  if (classifyEnvKey(key) === "public") {
    await setPublic({ key, value });
    return undefined;
  }
  const { ok, data } = await postApi("/api/env-vars", { projectId, key, value }, getToken);
  return ok ? undefined : (data.error ?? `Unable to save ${key}`);
}
