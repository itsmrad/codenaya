import { SANDBOX_GONE } from "./shared";

/**
 * Why the preview is over, when an answer from /api/sandbox/[id] says so; undefined for any other
 * answer, which says nothing about it (a proxy's 404, a failed check).
 */
export const previewEnd = (status: number, body: { code?: unknown; error?: unknown } | null): string | undefined => {
  if (status === 404 && body?.code === SANDBOX_GONE) return "This preview is no longer running. Your files are saved.";
  if (status === 409 && body?.code === "env_changed")
    return typeof body.error === "string" ? body.error : "The project's environment variables changed. Start the preview again.";
  return undefined;
};
