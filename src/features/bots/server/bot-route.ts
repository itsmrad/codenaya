import { NextResponse } from "next/server";

import { requireUserId } from "@/features/auth/server/require-user-id";
import { getAppError } from "@/lib/convex-error";

type BotRequest =
  | { ownerId: string; internalKey: string; refused: undefined }
  | { ownerId: undefined; internalKey: undefined; refused: NextResponse };

const refuse = (refused: NextResponse): BotRequest => ({ ownerId: undefined, internalKey: undefined, refused });

/** The signed-in owner and the internal key, or the response to return instead. */
export async function requireBotRequest(): Promise<BotRequest> {
  const { userId, unauthorized } = await requireUserId();
  if (unauthorized) return refuse(unauthorized);
  const internalKey = process.env.CODENAYA_CONVEX_INTERNAL_KEY;
  if (!internalKey) {
    return refuse(NextResponse.json({ error: "Internal key not configured" }, { status: 500 }));
  }
  return { ownerId: userId, internalKey, refused: undefined };
}

/** 404 for a bot or run that is missing, malformed or someone else's, so a caller can't tell which; rethrows the rest. */
export function botNotFound(error: unknown) {
  const appError = getAppError(error);
  if (appError?.code !== "NOT_FOUND") throw error;
  return NextResponse.json({ error: appError.message }, { status: 404 });
}
