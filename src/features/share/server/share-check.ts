import { fetchQuery } from "convex/nextjs";
import type { FunctionArgs } from "convex/server";

import { storedScanEnv } from "@/features/security/server/scan-stored-project";

import { shareFindings, type ShareFinding } from "../share-findings";
import { api } from "../../../../convex/_generated/api";

/**
 * High-risk findings in the files a share link save would share, checked
 * against the project's env vars; null when there are too many. Empty when the
 * save shares nothing new. `token` is the owner's; Convex checks the ownership.
 */
export async function highRiskShareFindings(
  share: FunctionArgs<typeof api.shareCheck.filesToScan>,
  token: string,
): Promise<ShareFinding[] | null> {
  const files = await fetchQuery(api.shareCheck.filesToScan, share, { token });
  if (!files) return [];
  const internalKey = process.env.CODENAYA_CONVEX_INTERNAL_KEY;
  if (!internalKey) throw new Error("CODENAYA_CONVEX_INTERNAL_KEY is not configured");
  return await shareFindings(files, await storedScanEnv(internalKey, share.projectId), share.projectId);
}
