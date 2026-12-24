import { ConvexError, type Infer } from "convex/values";
import type { FunctionReturnType } from "convex/server";
import { NextResponse } from "next/server";
import type { z } from "zod";

import { PROVIDER_KEY_ERROR_CODE } from "@/features/ai-providers/registry";
import { askModel } from "@/features/ai-providers/server/ask-model";
import { ProviderKeyError, type requireModelChoice } from "@/features/ai-providers/server/resolve-run-model";
import { convex } from "@/lib/convex-client";

import type { FilePatch } from "../run-patch";
import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import type { runProblemValidator, runTourValidator } from "../../../../convex/schema";

export interface ReportArgs {
  internalKey: string;
  userId: string;
  messageId: Id<"messages">;
}

/** A run as `runReports.runForServer` gives it, with changes to read. */
export type ReportedRun = Omit<FunctionReturnType<typeof api.runReports.runForServer>, "files"> & { files: FilePatch[] };

/** What is saved with the run: a tour, or the problems of a review. */
export type RunReport =
  | { tour: Infer<typeof runTourValidator> }
  | { problems: Infer<typeof runProblemValidator>[] };

const fail = (status: number, error: string, code?: string) =>
  NextResponse.json({ error, ...(code && { code }) }, { status });

const refusalStatus: Record<string, number> = { NOT_FOUND: 404, FORBIDDEN: 404, CONFLICT: 409 };

/** The run and its changes, as the model reads them. */
export const describeRun = ({ request, reply, files }: ReportedRun) =>
  [
    `<user_request>\n${request}\n</user_request>`,
    `<agent_reply>\n${reply}\n</agent_reply>`,
    ...files.map(
      ({ path, status, patch, note }) =>
        `<file path=${JSON.stringify(path)} status="${status}">\n${[patch, note && `(${note})`].filter(Boolean).join("\n")}\n</file>`,
    ),
  ].join("\n\n");

export const cut = (text: string, max: number) =>
  text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text.trim();

/**
 * Has a model write a report about a finished run and saves it with the run,
 * so it is paid only once. `chooseModel` makes the plan, credit and spend
 * checks (`requireModelChoice`) before anything is asked.
 */
export async function writeRunReport(
  { internalKey, userId, messageId }: ReportArgs,
  { kind, chooseModel, schema, prompt, read }: {
    kind?: "review";
    chooseModel: (run: ReportedRun) => ReturnType<typeof requireModelChoice>;
    schema: z.ZodType;
    prompt: (run: ReportedRun) => string;
    /** The model's answer within the sizes that are stored; null when it can't be used. */
    read: (answer: unknown, paths: string[]) => RunReport | null;
  },
) {
  let found;
  try {
    found = await convex.query(api.runReports.runForServer, { internalKey, userId, messageId, kind });
  } catch (error) {
    const status = error instanceof ConvexError ? refusalStatus[error.data?.code] : undefined;
    if (!status) throw error;
    return status === 404 ? fail(404, "Run not found") : fail(status, "This run hasn't finished yet.");
  }
  if (found.done) return NextResponse.json({ ok: true });
  if (!found.files?.length) return fail(409, "The changes of this run can't be compared anymore, so there is nothing to read.");
  const run: ReportedRun = { ...found, files: found.files };

  const { runModel, promoKind, rejected } = await chooseModel(run);
  if (rejected) return rejected;
  // A promotion's model would use up a promo run; Auto and the review never pick one, a default could be one.
  if (promoKind) return fail(503, "No model is available for this right now.", "ai_not_configured");

  const reportId = await convex.mutation(api.runReports.start, { internalKey, userId, messageId, kind });
  if (!reportId) return fail(409, "A model is already reading this run.", "report_running");

  const finish = (result: Partial<RunReport> & { charge?: { modelId: string; costUsd: number } }) =>
    convex.mutation(api.runReports.finish, { internalKey, userId, reportId, modelLabel: runModel.label, ...result });

  let asked;
  try {
    asked = await askModel({ internalKey, userId, choice: runModel, schema, prompt: prompt(run) });
  } catch (error) {
    // Makes room for another try. Nothing was answered, so nothing is charged.
    await finish({}).catch((cause: unknown) => console.error("[run-report] couldn't release the report:", cause));
    if (error instanceof ProviderKeyError) return fail(422, error.message, PROVIDER_KEY_ERROR_CODE);
    console.error("[run-report] model call failed:", error instanceof Error ? error.name : "unknown");
    return fail(502, "The model didn't answer. Try again in a moment.");
  }

  const report = read(asked.answer, run.files.map(({ path }) => path));
  await finish({ ...report, ...(asked.charge && { charge: asked.charge }) });
  if (!report) return fail(502, "The model's answer couldn't be used. Trying again asks it anew.");
  return NextResponse.json({ ok: true });
}
