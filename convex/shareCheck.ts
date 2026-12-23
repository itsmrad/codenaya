import { v, type Infer } from "convex/values";

import type { Doc } from "./_generated/dataModel";
import { query, type QueryCtx } from "./_generated/server";
import { verifyAuth } from "./auth";
import { appError } from "./errors";
import { getOwnedProject } from "./projects";
import { withoutPrivateFiles } from "./projectTransfer";
import { shareOptionsValidator } from "./schema";
import { checkpointTextFiles, findingLocations, projectTextFiles, publicEnvVars } from "./secretScan";
import type { ScanEnvVar } from "../src/features/security/scan-project";
import { MAX_FINDINGS, shareFindings, type AcceptedFindings } from "../src/features/share/share-findings";

/**
 * The secret scan (#300) for share links. Saving a link is checked here, so
 * every caller gets the same answer, and Remix is checked again when it runs:
 * a "latest" link also covers files saved after the owner's last look.
 */

export type ShareOptions = Infer<typeof shareOptionsValidator>;

/** The findings an owner was shown and accepted: `ShareFinding` ids, and whether the project was too large to scan. */
export const acceptedFindingsValidator = v.object({ ids: v.array(v.string()), tooLarge: v.boolean() });

const FINDING_ID = /^[0-9a-f]{32}$/;

type SharedVersion = Pick<Doc<"projects">, "_id" | "shareMode" | "shareCheckpointId">;

/** The text files Remix copies for this link, or null when there is too much to scan. */
async function sharedTextFiles(ctx: QueryCtx, project: SharedVersion) {
  const files =
    project.shareMode === "snapshot" && project.shareCheckpointId
      ? await checkpointTextFiles(ctx, project.shareCheckpointId)
      : await projectTextFiles(ctx, project._id);
  return files && withoutPrivateFiles(files);
}

/** The check of one shared version. Too large still lists what `envVars` hold. */
async function scanShared(ctx: QueryCtx, project: SharedVersion, envVars: ScanEnvVar[] = []) {
  const files = await sharedTextFiles(ctx, project);
  const findings = files && (await shareFindings(files, envVars, project._id));
  return findings
    ? { tooLarge: false, findings }
    : { tooLarge: true, findings: (await shareFindings([], envVars, project._id)) ?? [] };
}

/**
 * What saving `options` changes. Only new content or a link going live needs
 * the scan; minutes alone don't. Without options the save is "turn on" or
 * "Review", which always scan.
 */
export function shareChange(project: Doc<"projects">, options: ShareOptions | undefined, enable: boolean) {
  const takesSnapshot =
    options?.mode === "snapshot" &&
    Boolean(options.updateSnapshot || !project.shareCheckpointId || project.shareMode !== "snapshot");
  const needsCheck =
    takesSnapshot ||
    (options?.mode === "latest" && project.shareMode !== "latest") ||
    (enable && (!options || !project.shareToken || project.shareEnabled === false));
  return { takesSnapshot, needsCheck };
}

/**
 * Refuses to share files the scan flags unless the owner accepted everything
 * it finds now, so a finding that appeared after their review refuses again.
 * Returns what to record on the project.
 */
export async function assertShareChecked(ctx: QueryCtx, project: SharedVersion, accepted?: AcceptedFindings) {
  // The shared site inlines public env vars.
  const { tooLarge, findings } = await scanShared(ctx, project, await publicEnvVars(ctx, project._id));
  if ((tooLarge && !accepted?.tooLarge) || findings.some(({ id }) => !accepted?.ids.includes(id))) {
    const list = { findings: JSON.stringify(findings) };
    if (tooLarge) {
      throw appError(
        "LIMIT_EXCEEDED",
        "This project is too large to scan for secrets before sharing. " +
          'Check it for keys yourself, then choose "Continue anyway" to share.',
        { reason: "scan_too_large", ...list },
      );
    }
    throw appError(
      "CONFLICT",
      `The security scan found ${findings.length} likely secret(s) in this project: ${findingLocations(findings)}. ` +
        'Remove them, or choose "Continue anyway" to share.',
      { reason: "secrets_found", ...list },
    );
  }
  if (tooLarge) return { at: Date.now(), findings: null };
  // The share route's own findings are only known by the ids it passes on.
  const ids = new Set([...findings.map(({ id }) => id), ...(accepted?.ids.filter((id) => FINDING_ID.test(id)) ?? [])]);
  return ids.size > 0 ? { at: Date.now(), findings: [...ids].slice(0, MAX_FINDINGS) } : undefined;
}

/** Whether the shared files hold something the owner has not accepted for this link. */
async function needsReview(ctx: QueryCtx, project: Doc<"projects">) {
  const accepted = project.shareSecretScanAcknowledged?.findings;
  const { tooLarge, findings } = await scanShared(ctx, project);
  return tooLarge ? accepted !== null : findings.some(({ id }) => !accepted?.includes(id));
}

/** Refuses a Remix while the shared files need the owner's review. Uses the generic unavailable message. */
export async function assertCanRemixShared(ctx: QueryCtx, project: Doc<"projects">) {
  if (await needsReview(ctx, project)) {
    throw appError("CONFLICT", "This project can't be copied right now. Ask the owner to update the share link.");
  }
}

/** For the owner: whether visitors can't Remix until they review the check. Saving the link lists the findings. */
export const remixPaused = query({
  args: { projectId: v.id("projects") },
  returns: v.boolean(),
  handler: async (ctx, { projectId }) => {
    const identity = await verifyAuth(ctx);
    const project = await getOwnedProject(ctx, projectId, identity.subject);
    if (!project.shareToken || project.shareEnabled === false) return false;
    return await needsReview(ctx, project);
  },
});

/**
 * For the share route's part of the check: the files a save would share. Null
 * when the save needs no scan or the project is too large; the save itself
 * decides those.
 */
export const filesToScan = query({
  args: { projectId: v.id("projects"), options: v.optional(shareOptionsValidator) },
  returns: v.union(v.null(), v.array(v.object({ path: v.string(), content: v.optional(v.string()) }))),
  handler: async (ctx, { projectId, options }) => {
    const identity = await verifyAuth(ctx);
    const project = await getOwnedProject(ctx, projectId, identity.subject);
    const { takesSnapshot, needsCheck } = shareChange(project, options, true);
    if (!needsCheck) return null;
    return await sharedTextFiles(ctx, takesSnapshot || options?.mode === "latest" ? { _id: projectId } : project);
  },
});
