import { creditLimitsEnforced } from "@/features/billing/credits";
import { convex } from "@/lib/convex-client";
import { type RunSource } from "@/features/billing/credits";
import { readPlatformPermission } from "@/features/billing/server/platform-permission";
import { api } from "../../../../../convex/_generated/api";
import type { Id } from "../../../../../convex/_generated/dataModel";

/** Call inside a durable step: snapshot the real owner's balance once per run. */
export async function runCreditLimit(internalKey: string, projectId: Id<"projects">, source: RunSource) {
  if (!creditLimitsEnforced() || source !== "platform") return null;
  const project = await convex.query(api.system.getProjectById, { internalKey, projectId });
  if (!project) throw new Error("Project not found");
  const availability = await readPlatformPermission({ internalKey, userId: project.ownerId });
  return availability.creditsLeft;
}
