import type { Infer } from "convex/values";

import type { proofPointValidator } from "../../../convex/schema";
import { type AgentStep, FILE_WRITE_TOOLS } from "./agent-steps";

/** What a run has to prove (#348): points taken from the request, on its reply as `proofPoints`. */
export const MAX_PROOF_POINTS = 5;
export const MAX_PROOF_TEXT = 100;

export type ProofPoint = Infer<typeof proofPointValidator>;

export const PROOF_LABELS: Record<ProofPoint["status"], string> = {
  verified: "Verified",
  failed: "Failed",
  unchecked: "Not checked",
};

/** Texts as they may be stored: one line each, within the limits, none twice. */
export const clampProofTexts = (texts: string[]) =>
  [...new Set(texts.map((text) => text.replace(/\s+/g, " ").trim().slice(0, MAX_PROOF_TEXT)).filter(Boolean))].slice(0, MAX_PROOF_POINTS);

const MAX_PROOF_STEPS = 8;
const MAX_STEP_LINE = 200;
const MAX_NOTE = 200;

export type ProofResult = Omit<ProofPoint, "text">;

export const clampProofResult = ({ status, note, steps, changed, pictureId }: ProofResult): ProofResult => ({
  status,
  ...(note ? { note: note.slice(0, MAX_NOTE) } : {}),
  ...(steps?.length ? { steps: steps.slice(0, MAX_PROOF_STEPS).map((step) => step.slice(0, MAX_STEP_LINE)) } : {}),
  ...(changed ? { changed } : {}),
  ...(pictureId ? { pictureId } : {}),
});

export const PROOF_OUTDATED = "Files changed after it was checked.";

/**
 * The points as they stand: what was checked counts for nothing once a file was
 * written after the check, however the run ended.
 */
export const currentProof = (points: ProofPoint[], checkedAt: number | undefined, steps: AgentStep[] = []): ProofPoint[] => {
  if (checkedAt === undefined) return points;
  // By place, not by time: a turn's calls all start at once and run in their order.
  const check = steps.findLastIndex(({ tool, startedAt }) => tool === "checkBuild" && startedAt <= checkedAt);
  const outdated = steps.some(({ tool, startedAt, status, targets }, index) =>
    (FILE_WRITE_TOOLS.has(tool ?? "") || tool === "scaffoldViteApp") && (status !== "error" || Boolean(targets?.length)) &&
    (check < 0 ? startedAt > checkedAt : index > check));
  return outdated ? points.map((point) => point.status === "unchecked" ? point : { ...point, status: "unchecked", note: PROOF_OUTDATED }) : points;
};
