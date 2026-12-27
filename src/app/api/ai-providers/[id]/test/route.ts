import { requireUserId } from "@/features/auth/server/require-user-id";
import { CHATGPT_PROVIDER } from "@/features/ai-providers/registry";
import { CHATGPT_OFF_MESSAGE, checkChatGpt } from "@/features/ai-providers/server/chatgpt/access";
import { chatGptConfig } from "@/features/ai-providers/server/chatgpt/config";
import { openProviderKey } from "@/features/ai-providers/server/sealed-key";
import {
  testConnection,
  testFailureResponse,
} from "@/features/ai-providers/server/test-connection";
import {
  AI_PROVIDER_TEST_RATE_LIMIT,
  checkRateLimit,
  rateLimitedResponse,
} from "@/lib/rate-limit";
import { convex } from "@/lib/convex-client";

import { api } from "../../../../../../convex/_generated/api";
import { Id } from "../../../../../../convex/_generated/dataModel";

/**
 * POST /api/ai-providers/:id/test
 *
 * Re-tests a stored key and records the outcome on the row, so a key revoked
 * at the provider shows up as `invalid` in settings. The key is opened only in
 * this process and never returned.
 */

interface RouteParams {
  params: Promise<{ id: string }>;
}

function jsonError(error: string, status: number) {
  return Response.json({ ok: false, error }, { status });
}

/** A ChatGPT account has no key: its sign-in is checked, which also brings its models up to date. */
async function testChatGpt(internalKey: string, userId: string, keyId: Id<"aiProviderKeys">) {
  if (!chatGptConfig()) return jsonError(CHATGPT_OFF_MESSAGE, 404);
  try {
    const read = () => convex.query(api.aiProviders.getChatGpt, { internalKey, userId });
    const works = await checkChatGpt({ internalKey, read });
    await convex.mutation(api.system.updateAiProviderKeyStatus, {
      internalKey, keyId, userId,
      status: works ? "active" : "invalid", statusMessage: works ? undefined : "The sign-in has ended.",
    });
    return works ? Response.json({ ok: true, status: "active" }) : jsonError("Your ChatGPT sign-in has ended. Reconnect it.", 400);
  } catch (error) {
    console.error("[ai-providers/test] could not check ChatGPT", error);
    return jsonError("ChatGPT couldn't be checked. Try again in a few minutes.", 502);
  }
}

export async function POST(_request: Request, { params }: RouteParams) {
  const { userId, unauthorized } = await requireUserId();
  if (unauthorized) return unauthorized;

  const rateLimit = checkRateLimit(userId, AI_PROVIDER_TEST_RATE_LIMIT);
  if (!rateLimit.allowed) return rateLimitedResponse(rateLimit);

  const internalKey = process.env.CODENAYA_CONVEX_INTERNAL_KEY;
  if (!internalKey) {
    console.error("[ai-providers/test] CODENAYA_CONVEX_INTERNAL_KEY is not set");
    return jsonError("Server is not configured for provider keys", 500);
  }

  const keyId = (await params).id as Id<"aiProviderKeys">;

  let key;
  try {
    key = await convex.query(api.system.getAiProviderKeyForUser, {
      internalKey,
      keyId,
      userId,
    });
  } catch {
    // A malformed id fails Convex argument validation.
    key = null;
  }
  if (!key) return jsonError("Key not found", 404);

  if (key.provider === CHATGPT_PROVIDER) return await testChatGpt(internalKey, userId, key._id);

  let apiKey: string;
  try {
    apiKey = await openProviderKey(key);
  } catch (error) {
    console.error("[ai-providers/test] failed to open key", error);
    return jsonError("Could not read the stored key. Check server configuration.", 500);
  }

  const test = await testConnection({
    provider: key.provider,
    apiKey,
    baseUrl: key.baseUrl,
  });

  // Only a definite answer from the provider changes the stored status; a
  // timeout says nothing about the key itself.
  if (test.ok || test.kind === "unauthorized") {
    try {
      await convex.mutation(api.system.updateAiProviderKeyStatus, {
        internalKey,
        keyId,
        userId,
        status: test.ok ? "active" : "invalid",
        statusMessage: test.ok ? undefined : test.error,
      });
    } catch (error) {
      console.error("[ai-providers/test] failed to update status", error);
      return jsonError("Could not save the test result", 500);
    }
  }

  return test.ok
    ? Response.json({ ok: true, status: "active" })
    : testFailureResponse(test);
}
