import { z } from "zod";

import {
  MAX_TRY_STEPS,
  type PointOutcome,
  type TryStep,
  tryStepSchema,
} from "@/features/sandbox-preview/server/open-app";
import { convex } from "@/lib/convex-client";
import { errorLabel } from "@/lib/convex-error";
import { uploadBlob } from "@/lib/upload-blob";

import { api } from "../../../../../convex/_generated/api";
import type { Id } from "../../../../../convex/_generated/dataModel";
import { MAX_PROOF_POINTS, type ProofResult } from "../../proof-points";

/** The points of a run (#348) are tried in one passing build check, and once more after a correction. */
export const MAX_PROOF_CHECKS = 2;
/** Starts the part of a check's result about the points. Only a check that tried them has it. */
const PROOF_TRIED = "Points of the user, tried in the app:";
const PICTURE_UPLOAD_MS = 10_000;
const MAX_STEP_WORD = 80;

export const pointsSchema = z
  .array(z.object({ point: z.number().int(), steps: z.array(tryStepSchema).max(MAX_TRY_STEPS) }))
  .max(MAX_PROOF_POINTS)
  .optional()
  .describe(
    `Steps that show each point the user will look at is true, by its number, up to ${MAX_TRY_STEPS} each. ` +
    "Each point starts on a fresh first page. The last step must be a look for a text that only the point being true brings up, " +
    "and that is not there before the steps. Steps you leave out stay as they were. The rules of tryOut hold here too",
  );
type GivenPoints = z.infer<typeof pointsSchema>;

const quoted = (words = "") => {
  const line = words.replace(/\s+/g, " ").trim();
  return `"${line.length > MAX_STEP_WORD ? `${line.slice(0, MAX_STEP_WORD - 1)}…` : line}"`;
};

/** A step as the user reads it. The words in it are the agent's, so they are only ever shown as text. */
export const describeTryStep = ({ action, target, text }: TryStep) => ({
  click: `Click ${quoted(target)}`,
  type: `Type ${quoted(text)} in ${quoted(target)}`,
  enter: `Press Enter in ${quoted(target)}`,
  choose: `Choose ${quoted(text)} in ${quoted(target)}`,
  look: `Look for ${quoted(target)}`,
})[action];

/**
 * The agent's steps per point over a run's checks. Make one per execution of the
 * function body: a replay makes the same calls and reads the same results again.
 */
export const createProofChecks = (texts: string[]) => {
  let steps: TryStep[][] = texts.map(() => []);
  let tried: TryStep[][] | undefined;
  let checks = 0;
  return {
    /** Takes what the agent gave for this check. Null when there is nothing to try, or no try left. */
    take(given: GivenPoints) {
      if (texts.length === 0) return null;
      steps = steps.map((before, index) => given?.find(({ point }) => point === index + 1)?.steps ?? before);
      if (checks >= MAX_PROOF_CHECKS || steps.every((list) => list.length === 0)) return null;
      const changed = steps.map((list, index) => Boolean(tried?.[index].length) && JSON.stringify(list) !== JSON.stringify(tried?.[index]));
      return { steps, changed, retry: checks > 0 };
    },
    /** Counts the check when its result says that the points were tried. */
    note(result: string) {
      if (!result.includes(PROOF_TRIED)) return;
      checks += 1;
      tried = steps;
    },
  };
};
export type ProofCheck = NonNullable<ReturnType<ReturnType<typeof createProofChecks>["take"]>>;

/** What came of the points, for the agent. Our own words only: nothing the page said. */
export const proofReport = (outcomes: PointOutcome[], retry: boolean) => {
  const lines = outcomes.map(({ status, note }, index) =>
    `${index + 1}. ${status === "verified" ? "verified" : `${status === "failed" ? "FAILED" : "not checked"}: ${note}`}`);
  const next = outcomes.every(({ status }) => status === "verified") ? ""
    : retry ? "\nThe points were tried for the last time, so don't work on them any more. Tell the user in the summary which failed or were not checked."
    : "\nIf a point failed or a step could not be done, find out from the code whether the steps or the app are wrong. Correct that once, call checkBuild again with the new steps, and then leave it.";
  return `\n${PROOF_TRIED}\n${lines.join("\n")}${next}`;
};

/** Uploads a picture; undefined when that fails, as the verdict stands without it. */
const upload = async (internalKey: string, picture: Uint8Array) => {
  try {
    return await uploadBlob(internalKey, Buffer.from(picture), PICTURE_UPLOAD_MS, "image/jpeg");
  } catch (error) {
    console.error("[proof] could not upload a picture", errorLabel(error));
    return undefined;
  }
};

/** Puts the outcomes on the running reply. Best effort: the build check stands without them. */
export const saveProof = async (internalKey: string, messageId: Id<"messages">, { steps, changed }: ProofCheck, outcomes: PointOutcome[]) => {
  const pictureIds = await Promise.all(outcomes.map(({ picture }) => picture && upload(internalKey, picture)));
  const results: ProofResult[] = outcomes.map(({ status, note }, index) => ({
    status,
    ...(note ? { note } : {}),
    ...(steps[index].length > 0 ? { steps: steps[index].map(describeTryStep) } : {}),
    ...(changed[index] ? { changed: true as const } : {}),
    ...(pictureIds[index] ? { pictureId: pictureIds[index] } : {}),
  }));
  try {
    if (await convex.mutation(api.proofPoints.finish, { internalKey, messageId, results })) return;
  } catch (error) {
    console.error("[proof] could not save what came of the points", errorLabel(error));
  }
  for (const storageId of pictureIds) {
    if (storageId) await convex.mutation(api.system.releaseUpload, { internalKey, storageId }).catch(() => {});
  }
};
