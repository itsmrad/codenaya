import type { Infer } from "convex/values";

import type { proofPointValidator } from "../../../convex/schema";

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
