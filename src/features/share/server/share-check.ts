import { fetchQuery } from "convex/nextjs";
import type { FunctionArgs } from "convex/server";

import { scanProject, type ScanFinding } from "@/features/security/scan-project";
import { storedScanEnv } from "@/features/security/server/scan-stored-project";

import { api } from "../../../../convex/_generated/api";

/**
 * High-risk findings in the files a share link save would share, including
 * hard-coded values of the project's stored secrets. Empty when the save
 * shares nothing new. `token` is the owner's; Convex checks the ownership.
 */
export async function highRiskShareFindings(
  share: FunctionArgs<typeof api.shareCheck.filesToScan>,
  token: string,
): Promise<ScanFinding[]> {
  const files = await fetchQuery(api.shareCheck.filesToScan, share, { token });
  if (!files) return [];
  const internalKey = process.env.CODENAYA_CONVEX_INTERNAL_KEY;
  if (!internalKey) throw new Error("CODENAYA_CONVEX_INTERNAL_KEY is not configured");
  const env = await storedScanEnv(internalKey, share.projectId);
  return scanProject(files, env).filter((finding) => finding.severity === "high");
}
