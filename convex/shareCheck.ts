import { v, type Infer } from "convex/values";

import type { Doc } from "./_generated/dataModel";
import { query, type QueryCtx } from "./_generated/server";
import { verifyAuth } from "./auth";
import { appError } from "./errors";
import { getOwnedProject } from "./projects";
import { withoutPrivateFiles } from "./projectTransfer";
import { shareOptionsValidator } from "./schema";
import { checkpointTextFiles, findingLocations, projectTextFiles, publicEnvVars } from "./secretScan";
import { scanProject, type ScanFinding } from "../src/features/security/scan-project";

/**
 * The secret scan (#300) for share links. Saving a link is checked here, so
 * every caller gets the same answer, and Remix is checked again when it runs:
 * a "latest" link also covers files saved after the owner's last look.
 */

export type ShareOptions = Infer<typeof shareOptionsValidator>;

/** Findings kept on the project row; a project with more counts as too large to scan. */
const MAX_FINDINGS = 500;

const isHighRisk = (finding: ScanFinding) => finding.severity === "high";

type SharedVersion = Pick<Doc<"projects">, "_id" | "shareMode" | "shareCheckpointId">;

/** The text files Remix copies for this link, or null when there is too much to scan. */
async function sharedTextFiles(ctx: QueryCtx, project: SharedVersion) {
  const files =
    project.shareMode === "snapshot" && project.shareCheckpointId
      ? await checkpointTextFiles(ctx, project.shareCheckpointId)
      : await projectTextFiles(ctx, project._id);
  return files && withoutPrivateFiles(files);
}

/**
 * Identifies a finding by its rule and text, so an accepted one stays accepted
 * when its line moves, and a changed line counts as new. A one-way digest.
 */
async function fingerprint({ line, rule }: ScanFinding, contents: string[]) {
  const text = contents.map((content) => {
    const lines = content.split("\n").slice((line ?? 1) - 1);
    // This rule matches a key's first line; the key itself is on the lines below.
    const last = rule === "private-key" ? lines.findIndex((l) => l.includes("-----END ")) : 0;
    return lines.slice(0, last === -1 ? undefined : last + 1).map((l) => l.trim());
  });
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify([rule, text])));
  return Array.from(new Uint8Array(digest, 0, 16), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** High-risk findings in the shared files with their fingerprints, or null when there is too much to scan. */
async function sharedFindings(ctx: QueryCtx, project: SharedVersion) {
  const files = await sharedTextFiles(ctx, project);
  if (!files) return null;
  const findings = scanProject(files, []).filter(isHighRisk);
  if (findings.length > MAX_FINDINGS) return null;
  return await Promise.all(
    findings.map(async (finding) => {
      const contents = files.flatMap((f) => (f.path === finding.file && f.content !== undefined ? [f.content] : []));
      return { finding, id: await fingerprint(finding, contents) };
    }),
  );
}

/** What saving `options` changes. Only new content or a link going live needs the scan; minutes alone don't. */
export function shareChange(project: Doc<"projects">, options: ShareOptions | undefined, enable: boolean) {
  const takesSnapshot =
    options?.mode === "snapshot" &&
    Boolean(options.updateSnapshot || !project.shareCheckpointId || project.shareMode !== "snapshot");
  const needsCheck =
    takesSnapshot ||
    (options?.mode === "latest" && project.shareMode !== "latest") ||
    (enable && (!project.shareToken || project.shareEnabled === false));
  return { takesSnapshot, needsCheck };
}

/**
 * Refuses to share files the scan flags unless the owner chose "Continue
 * anyway". Always scans, and returns what to record on the project when they did.
 */
export async function assertShareChecked(ctx: QueryCtx, project: SharedVersion, acknowledged: boolean) {
  const files = await sharedFindings(ctx, project);
  if (files === null) {
    if (acknowledged) return { at: Date.now(), findings: null };
    throw appError(
      "LIMIT_EXCEEDED",
      "This project is too large to scan for secrets before sharing. " +
        'Check it for keys yourself, then choose "Continue anyway" to share.',
      { reason: "scan_too_large" },
    );
  }
  // The shared site inlines public env vars.
  const env = scanProject([], await publicEnvVars(ctx, project._id)).filter(isHighRisk);
  const findings = [...files.map(({ finding }) => finding), ...env];
  if (findings.length === 0) return undefined;
  if (acknowledged) return { at: Date.now(), findings: [...new Set(files.map(({ id }) => id))] };
  throw appError(
    "CONFLICT",
    `The security scan found ${findings.length} likely secret(s) in this project: ${findingLocations(findings)}. ` +
      'Remove them, or choose "Continue anyway" to share.',
    { reason: "secrets_found", findings: JSON.stringify(findings) },
  );
}

/** Findings the owner has not accepted for this link; null when it is too large to scan and that was not accepted. */
async function openFindings(ctx: QueryCtx, project: Doc<"projects">) {
  const accepted = project.shareSecretScanAcknowledged?.findings;
  const findings = await sharedFindings(ctx, project);
  if (findings === null) return accepted === null ? [] : null;
  return findings.filter(({ id }) => !accepted?.includes(id)).map(({ finding }) => finding);
}

/** Refuses a Remix while the shared files need the owner's review. Tells the visitor nothing about why. */
export async function assertCanRemixShared(ctx: QueryCtx, project: Doc<"projects">) {
  const findings = await openFindings(ctx, project);
  if (findings === null || findings.length > 0) {
    throw appError("CONFLICT", "This project can't be copied right now. Ask the owner to update the share link.");
  }
}

const findingValidator = v.object({
  file: v.string(),
  line: v.union(v.number(), v.null()),
  rule: v.string(),
  severity: v.union(v.literal("high"), v.literal("medium")),
});

/** For the owner: what currently stops visitors from copying the shared project; null when nothing does. */
export const remixPaused = query({
  args: { projectId: v.id("projects") },
  returns: v.union(v.null(), v.object({ findings: v.array(findingValidator), tooLarge: v.boolean() })),
  handler: async (ctx, { projectId }) => {
    const identity = await verifyAuth(ctx);
    const project = await getOwnedProject(ctx, projectId, identity.subject);
    if (!project.shareToken || project.shareEnabled === false) return null;
    const findings = await openFindings(ctx, project);
    if (findings === null) return { findings: [], tooLarge: true };
    return findings.length > 0 ? { findings, tooLarge: false } : null;
  },
});

/**
 * For the share route: the files a save would share, so it can also look for
 * stored secret values, which are sealed here. Null when the save needs no
 * scan or the project is too large; the save itself decides those.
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
