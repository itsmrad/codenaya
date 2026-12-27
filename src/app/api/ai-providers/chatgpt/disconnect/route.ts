import { openTokens } from "@/features/ai-providers/server/chatgpt/access";
import { chatGptConfig } from "@/features/ai-providers/server/chatgpt/config";
import { revoke } from "@/features/ai-providers/server/chatgpt/oauth";
import { requireUserId } from "@/features/auth/server/require-user-id";
import { convex } from "@/lib/convex-client";

import { api } from "../../../../../../convex/_generated/api";

/**
 * POST /api/ai-providers/chatgpt/disconnect
 *
 * Ends the session at OpenAI and deletes the tokens, also on a server whose sign-in was turned
 * off since. `revoked: false`: they are deleted here, but OpenAI didn't confirm its side.
 */
export async function POST() {
  const { userId, unauthorized } = await requireUserId();
  if (unauthorized) return unauthorized;
  const internalKey = process.env.CODENAYA_CONVEX_INTERNAL_KEY;
  if (!internalKey) return Response.json({ ok: false, error: "Server is not configured for provider keys" }, { status: 500 });

  try {
    const row = await convex.query(api.aiProviders.getChatGpt, { internalKey, userId });
    const tokens = row && await openTokens(row).catch(() => null);
    const revoked = !row || Boolean(row.chatgpt && tokens && await revoke(row.chatgpt.clientId, tokens.refreshToken, chatGptConfig()));
    await convex.mutation(api.aiProviders.deleteChatGpt, { internalKey, userId });
    return Response.json({ ok: true, revoked });
  } catch (error) {
    console.error("[chatgpt/disconnect] failed", error);
    return Response.json({ ok: false, error: "Could not disconnect ChatGPT. Please try again." }, { status: 500 });
  }
}
