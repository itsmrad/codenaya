import type { Infer } from "convex/values";

import type { proofPointValidator } from "../../../convex/schema";
import { type AgentStep, FILE_WRITE_TOOLS } from "./agent-steps";

/** What a run has to prove (#348): points taken from the request, on its reply as `proofPoints`. */
export const MAX_PROOF_POINTS = 5;
export const MAX_PROOF_TEXT = 100;
/** Runs of a project whose pictures are kept. Older receipts keep their words. */
export const MAX_PICTURED_RUNS = 10;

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

const count = (points: Pick<ProofPoint, "status">[], status: ProofPoint["status"]) => points.filter((point) => point.status === status).length;

/** "1 of 4 points failed", "3 of 4 points verified", or null when all are, which is for the build to say. */
export const proofOutcome = (points: Pick<ProofPoint, "status">[]) => {
  const failed = count(points, "failed");
  if (failed > 0) return `${failed} of ${points.length} points failed`;
  const verified = count(points, "verified");
  return verified === points.length ? null : `${verified} of ${points.length} points verified`;
};

/** Text of a point inside Markdown, as nothing but text. */
const plain = (text: string) => text.replace(/[\\`*_[\]<>#|~]/g, "\\$&");

/** Added to the reply whatever the model wrote, so no summary can pass over a point that is not true. */
export const proofNote = (points: Pick<ProofPoint, "text" | "status">[]) => {
  const outcome = proofOutcome(points);
  if (!outcome) return undefined;
  const list = (status: ProofPoint["status"], title: string) => {
    const texts = points.filter((point) => point.status === status).map(({ text }) => `- ${plain(text)}`);
    return texts.length > 0 ? `\n\n${title}:\n${texts.join("\n")}` : "";
  };
  return `**Points:** ${outcome}.${list("failed", "Failed")}${list("unchecked", "Not checked")}`;
};

/** The request behind "Fix this one": that point and nothing else. */
export const fixPointMessage = ({ text, note }: Pick<ProofPoint, "text" | "note">) =>
  `Fix this one point: ${text}${note ? `\n\nWhat the check in the app found: ${note}` : ""}\n\nLeave everything else as it is.`;
