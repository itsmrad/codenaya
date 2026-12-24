import type { FunctionArgs } from "convex/server";
import { customAlphabet } from "nanoid";

import { inngest } from "@/inngest/client";
import { convex } from "@/lib/convex-client";
import { errorLabel } from "@/lib/convex-error";

import { api } from "../../../../convex/_generated/api";
import type { Doc } from "../../../../convex/_generated/dataModel";
import { getOwnedConnection, KILL_TIMEOUT_MS, openConnection } from "./connected-accounts";
import {
  type ConnectedE2b, SandboxAccountBlockedError, SandboxConfigError, SandboxImageNotFoundError, SandboxKeyRejectedError,
  SandboxRateLimitError, SandboxTimeoutError, SandboxUnreachableError, type TemplateBuildRef,
} from "./provider/types";
import { retryKillLater } from "./runtime-fence";
import { TEMPLATE_RECIPE_VERSION } from "./template-recipe";

/**
 * Builds our template in a user's own E2B account and tests it (ADR 0015, "Accounts"), as steps
 * of the job in inngest/build-sandbox-template.ts. Each step reads the connection again and stops
 * unless the attempt is still its own, and can be repeated: the template's name is saved before
 * it is created and the build's id before it starts, so no repeat starts a second build.
 */

export const TEMPLATE_BUILD_EVENT = "sandbox/template.build";

/** The event's data: ids only. The job reads the key from the connection. */
export interface TemplateBuildJob {
  connectionId: string;
  userId: string;
  attemptId: string;
}

type Connection = Doc<"sandboxConnections">;
type Change = FunctionArgs<typeof api.sandboxConnections.updateTemplateBuild>["change"];
/** "over": the attempt ended, by itself or because it is no longer the connection's. */
type StepResult = "done" | "over";
type BuildProgress = "building" | "ready" | "over";

/** The test sandbox ends by itself after this, should its job crash before the kill. */
const TEST_LIFETIME_MS = 5 * 60_000;
const TEST_TIMEOUT_MS = 30_000;

/** What template names may contain, and long enough that no one else's has the same. */
const randomName = customAlphabet("0123456789abcdefghijklmnopqrstuvwxyz", 16);
const newTemplateName = () => `codenaya-node22-r${TEMPLATE_RECIPE_VERSION}-${randomName()}`;

/** Whether repeating the step can help, and whether the build itself is spent, so the next attempt needs a new one. */
const FAILURES = {
  key_rejected: { isFinal: true, isBuildOver: false },
  // Ours to fix: the saved key doesn't open, or our server's settings rule out users' accounts.
  cannot_open: { isFinal: true, isBuildOver: false },
  account_blocked: { isFinal: true, isBuildOver: false },
  rate_limited: { isFinal: false, isBuildOver: false },
  provider_unreachable: { isFinal: false, isBuildOver: false },
  // The name we were about to use is taken: whatever has it is not ours.
  name_taken: { isFinal: true, isBuildOver: true },
  template_missing: { isFinal: false, isBuildOver: true },
  build_failed: { isFinal: true, isBuildOver: true },
  test_failed: { isFinal: true, isBuildOver: true },
  // The user made it public; the next attempt builds a private one.
  template_public: { isFinal: true, isBuildOver: true },
  not_started: { isFinal: true, isBuildOver: false },
  internal: { isFinal: false, isBuildOver: false },
};
type FailureCode = keyof typeof FAILURES;

/** The only thing about a failure that leaves this file: E2B's text can hold build output, or echo the key. */
class TemplateBuildError extends Error {
  name = "TemplateBuildError";
  constructor(readonly code: FailureCode) {
    super(code);
  }
}

/** What a failure is called wherever it is stored or shown; "internal" when it isn't one we know. */
export const failureCode = (error: unknown): FailureCode => {
  if (error instanceof TemplateBuildError) return error.code;
  if (error instanceof SandboxKeyRejectedError) return "key_rejected";
  if (error instanceof SandboxConfigError) return "cannot_open";
  if (error instanceof SandboxAccountBlockedError) return "account_blocked";
  if (error instanceof SandboxRateLimitError) return "rate_limited";
  if (error instanceof SandboxImageNotFoundError) return "template_missing";
  if (error instanceof SandboxUnreachableError || error instanceof SandboxTimeoutError) return "provider_unreachable";
  return "internal";
};

const requireInternalKey = () => {
  const internalKey = process.env.CODENAYA_CONVEX_INTERNAL_KEY;
  if (!internalKey) throw new Error("CODENAYA_CONVEX_INTERNAL_KEY is not set");
  return internalKey;
};

/** The connection, when the job's attempt is the one under way there. */
async function findAttempt({ connectionId, userId, attemptId }: TemplateBuildJob) {
  const row = await getOwnedConnection({ provider: "e2b", account: connectionId }, userId);
  const build = row?.templateBuild;
  return row && build?.state === "building" && build.attemptId === attemptId ? { row, build } : null;
}

/** False when the attempt is over; Convex decides that in the same transaction as the write. */
const save = ({ connectionId, userId, attemptId }: TemplateBuildJob, { secretRef }: Connection, change: Change) =>
  convex.mutation(api.sandboxConnections.updateTemplateBuild, {
    internalKey: requireInternalKey(), connectionId, userId, attemptId, secretRef, change,
  });

/** Ends the attempt, if it is still under way. Throws only a code: Convex's own error can quote our internal key. */
export async function failTemplateBuild(job: TemplateBuildJob, reason: string) {
  const errorCode = reason in FAILURES ? (reason as FailureCode) : "internal";
  try {
    const attempt = await findAttempt(job);
    if (attempt) await save(job, attempt.row, { to: "failed", errorCode, isBuildOver: FAILURES[errorCode].isBuildOver });
  } catch (error) {
    console.error("[template-build] could not save a failure", job.connectionId, errorCode, errorLabel(error));
    throw new TemplateBuildError(errorCode);
  }
}

interface Attempt {
  account: ConnectedE2b;
  row: Connection;
  build: NonNullable<Connection["templateBuild"]>;
  /** Saves progress; throws `Over` when the attempt is no longer the connection's. */
  save(change: Change): Promise<void>;
}
class Over extends Error {}

/** One step of the job. A failure that repeating can't help ends the attempt; any other is thrown, as its code alone. */
async function runStep<T extends string>(job: TemplateBuildJob, work: (attempt: Attempt) => Promise<T>): Promise<T | "over"> {
  try {
    const attempt = await findAttempt(job);
    if (!attempt) return "over";
    return await work({
      ...attempt,
      account: await openConnection(attempt.row),
      save: async (change) => {
        if (!(await save(job, attempt.row, change))) throw new Over();
      },
    });
  } catch (error) {
    if (error instanceof Over) return "over";
    const code = failureCode(error);
    console.warn("[template-build] step failed", job.connectionId, code, errorLabel(error));
    // A new error, without a cause: Inngest stores what a step throws.
    if (!FAILURES[code].isFinal) throw new TemplateBuildError(code);
    await failTemplateBuild(job, code);
    return "over";
  }
}

const idsOf = ({ templateId, buildId }: Attempt["build"]): TemplateBuildRef => {
  if (!templateId || !buildId) throw new TemplateBuildError("internal");
  return { templateId, buildId };
};

/** Whether the build taken over from an earlier attempt can still be used: with a new key, the account may be another. */
const isUsable = async ({ templates }: ConnectedE2b, build: Attempt["build"]) => {
  const status = await templates.status(idsOf(build)).catch(async (error: unknown) => {
    // How E2B answers for another account's template, but also for a blocked account, and a proxy
    // for anything. Our build may be running then, so only an account without its name lacks it.
    if (error instanceof SandboxAccountBlockedError && !(await templates.find(build.name))) return "missing" as const;
    throw error;
  });
  return status !== "missing" && status !== "error";
};

/** Makes sure that the attempt has a build to go on with, or a saved name that no template has. */
export const reserveTemplate = (job: TemplateBuildJob) =>
  runStep<StepResult>(job, async ({ account, build, save }) => {
    let { name } = build;
    if (build.buildId) {
      if (await isUsable(account, build)) return "done";
      name = newTemplateName();
      await save({ to: "renamed", name });
    }
    if (await account.templates.find(name)) throw new TemplateBuildError("name_taken");
    return "done";
  });

/**
 * Creates the template and saves its ids; its build isn't started yet. The name was free in the
 * step before, so a template that has it now is the one a crashed run of this step created.
 */
export const createTemplate = (job: TemplateBuildJob) =>
  runStep<StepResult>(job, async ({ account: { templates }, build, save }) => {
    if (build.buildId) return "done";
    const found = await templates.find(build.name);
    const { templateId, buildId } = found?.buildId ? { ...found, buildId: found.buildId } : await templates.create(build.name);
    await save({ to: "created", templateId, buildId });
    return "done";
  });

/** Starts the saved build, unless it was started already. */
export const startTemplate = (job: TemplateBuildJob) =>
  runStep<BuildProgress>(job, async ({ account: { templates }, build }) => {
    const ids = idsOf(build);
    const status = await templates.status(ids);
    if (status === "missing") throw new TemplateBuildError("template_missing");
    if (status === "waiting") await templates.start(ids);
    return status === "ready" ? "ready" : "building";
  });

export const checkTemplate = (job: TemplateBuildJob) =>
  runStep<BuildProgress>(job, async ({ account: { templates }, build }) => {
    const status = await templates.status(idsOf(build));
    if (status === "error") throw new TemplateBuildError("build_failed");
    if (status === "missing") throw new TemplateBuildError("template_missing");
    return status === "ready" ? "ready" : "building";
  });

/**
 * Checks that the template is private, then runs Node in one sandbox from the build and kills it; only
 * then is the connection ready. E2B makes templates private, so each build asks once, not every start.
 */
export const testTemplate = (job: TemplateBuildJob) =>
  runStep<StepResult>(job, async ({ account: { templates }, row, build, save }) => {
    await save({ to: "testing" });
    const found = await templates.find(build.name);
    if (!found) throw new TemplateBuildError("template_missing");
    if (found.isPublic === undefined) throw new TemplateBuildError("provider_unreachable");
    if (found.isPublic) throw new TemplateBuildError("template_public");
    const account = await openConnection(row, idsOf(build));
    // Without a `userId`, by which previews are counted: a test is not one of the user's three.
    const sandbox = await account.create({ timeoutMs: TEST_LIFETIME_MS, metadata: { purpose: "template-test" } });
    let version: string;
    try {
      const { exitCode, stdout } = await sandbox.run("node --version", { timeoutMs: TEST_TIMEOUT_MS, requestTimeoutMs: TEST_TIMEOUT_MS });
      version = exitCode === 0 ? stdout : "";
    } finally {
      await sandbox.kill({ requestTimeoutMs: KILL_TIMEOUT_MS }).catch(async (error: unknown) => {
        await retryKillLater(sandbox);
        throw error;
      });
    }
    if (!version.startsWith("v22.")) throw new TemplateBuildError("test_failed");
    await save({ to: "ready" });
    return "done";
  });

/**
 * Starts building our template in the user's account, which costs them build time and storage:
 * call it only when they asked for it. "ready": the account already has this recipe's template.
 */
export async function startTemplateBuild({ userId, connectionId }: { userId: string; connectionId: string }): Promise<"started" | "building" | "ready" | "not_found" | "not_started"> {
  const row = await getOwnedConnection({ provider: "e2b", account: connectionId }, userId);
  if (!row) return "not_found";
  const job: TemplateBuildJob = { userId, connectionId, attemptId: randomName() };
  const begun = await convex.mutation(api.sandboxConnections.beginTemplateBuild, {
    internalKey: requireInternalKey(), ...job, name: newTemplateName(), recipeVersion: TEMPLATE_RECIPE_VERSION,
  });
  if (begun !== "started") return begun;
  try {
    // The id: Inngest runs an event it got twice only once.
    await inngest.send({ id: job.attemptId, name: TEMPLATE_BUILD_EVENT, data: job });
    return "started";
  } catch (error) {
    console.error("[template-build] could not start the job", connectionId, errorLabel(error));
    await failTemplateBuild(job, "not_started");
    return "not_started";
  }
}
