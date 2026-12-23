import { auth } from "@clerk/nextjs/server";
import { fetchAction } from "convex/nextjs";
import { after } from "next/server";
import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import type { AcceptedFindings, ShareFinding } from "@/features/share/share-findings";
import { bootPreview, heartbeatPreview, preparePreview, previewState } from "@/features/share/server/public-preview";
import { highRiskShareFindings } from "@/features/share/server/share-check";
import { getAppError } from "@/lib/convex-error";
import { checkRateLimit, rateLimitedResponse } from "@/lib/rate-limit";

export const maxDuration = 300;

/** The owner has to review the project check first: locations and rules only, never a matched value. */
const refused = (code: "secrets_found" | "scan_too_large", findings: ShareFinding[]) =>
  Response.json({ error: "Review the security check before sharing", code, findings }, { status: 409 });

const isAccepted = (value: unknown): value is AcceptedFindings =>
  typeof value === "object" && value !== null &&
  "ids" in value && Array.isArray(value.ids) && value.ids.every((id) => typeof id === "string") &&
  "tooLarge" in value && typeof value.tooLarge === "boolean";

/** One owner request saves the options, preserves the slug and optionally warms the site. */
export async function POST(request: Request) {
  const { userId, getToken } = await auth();
  if (!userId) return Response.json({ error: "Unauthorized" }, { status: 401 });
  const token = await getToken({ template: "convex" });
  if (!token) return Response.json({ error: "Unauthorized" }, { status: 401 });
  const body: unknown = await request.json().catch(() => null);
  if (!body || typeof body !== "object" || !("projectId" in body) || typeof body.projectId !== "string") {
    return Response.json({ error: "Invalid share options" }, { status: 400 });
  }
  const enableOnly = "enableOnly" in body && body.enableOnly === true;
  if (!enableOnly && (!("mode" in body) || (body.mode !== "snapshot" && body.mode !== "latest") ||
      !("minutes" in body) || ![0, 15, 30, 60].includes(body.minutes as number) ||
      ("updateSnapshot" in body && typeof body.updateSnapshot !== "boolean"))) {
    return Response.json({ error: "Invalid share options" }, { status: 400 });
  }
  const accepted = "acceptedFindings" in body ? body.acceptedFindings : undefined;
  if (accepted !== undefined && !isAccepted(accepted)) {
    return Response.json({ error: "Invalid share options" }, { status: 400 });
  }
  const ip = request.headers.get("x-forwarded-for")?.split(",")[0].trim() || "unknown";
  const limit = checkRateLimit(ip, { scope: "public-preview-start", limit: 5, windowMs: 60_000 });
  if (!limit.allowed) return rateLimitedResponse(limit);
  // Convex verifies ownership before either configuring or issuing a token.
  const options = !enableOnly && "mode" in body && "minutes" in body ? {
    mode: body.mode as "snapshot" | "latest", minutes: body.minutes as 0 | 15 | 30 | 60,
    updateSnapshot: "updateSnapshot" in body ? body.updateSnapshot as boolean : false,
  } : undefined;
  const share = { projectId: body.projectId as Id<"projects">, ...(options ? { options } : {}) };
  let slug: string;
  try {
    // The route's part of the check; Convex runs its own either way.
    const findings = await highRiskShareFindings(share, token);
    if (!findings && !accepted?.tooLarge) return refused("scan_too_large", []);
    if (findings?.some(({ id }) => !accepted?.ids.includes(id))) return refused("secrets_found", findings);
    slug = await fetchAction(api.projects.createShareLink, {
      ...share, ...(accepted ? { acceptedFindings: { ids: accepted.ids, tooLarge: accepted.tooLarge } } : {}),
    }, { token });
  } catch (error) {
    const data = getAppError(error);
    if (data?.reason === "secrets_found" || data?.reason === "scan_too_large") {
      return refused(data.reason, JSON.parse(data.findings) as ShareFinding[]);
    }
    throw error;
  }
  if (enableOnly) return Response.json({ status: "saved" });
  try {
    const current = await previewState(slug);
    if (!options?.minutes && !current.sandboxId && current.status !== "error") return Response.json({ status: "saved" });
    const prepared = await preparePreview(slug, undefined, true);
    if (prepared.state.status === "boot") after(() => bootPreview(slug, prepared));
    const state = prepared.state.sandboxId ? await heartbeatPreview(slug, prepared.state) : prepared.state;
    return Response.json({ status: state.status });
  } catch (error) {
    console.warn("[share-link] preview start failed:", error instanceof Error ? error.name : "unknown error");
    return Response.json({ status: "error" });
  }
}
