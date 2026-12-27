"use client";

import { CHATGPT_USAGE_URL } from "../chatgpt-plan";
import { useAiProviderKeys } from "../hooks/use-ai-providers";
import { CHATGPT_PROVIDER } from "../registry";

/** To where the user sees and limits what apps use of their plan. 44 px to touch. */
export const ManageUsageLink = () => (
  <a
    href={CHATGPT_USAGE_URL}
    target="_blank"
    rel="noopener noreferrer"
    className="relative text-foreground underline underline-offset-2 pointer-coarse:after:absolute pointer-coarse:after:-inset-x-2 pointer-coarse:after:-inset-y-3.5"
  >
    Manage usage
  </a>
);

/** One line by the composer while the picked model runs on the user's ChatGPT plan. */
export const PlanUsageNote = ({ keyId }: { keyId?: string }) => {
  const keys = useAiProviderKeys();
  if (!keyId || keys?.find(({ _id }) => _id === keyId)?.provider !== CHATGPT_PROVIDER) return null;
  return (
    <p className="mt-2 px-1 text-xs text-muted-foreground">
      Using ChatGPT plan · <ManageUsageLink />
    </p>
  );
};
