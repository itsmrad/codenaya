import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import {
  action,
  internalMutation,
  mutation,
  query,
  type MutationCtx,
  type QueryCtx,
} from "./_generated/server";
import { copyCheckpointFiles, createCheckpoint, deleteCheckpoint, runningAgent } from "./checkpoints";
import { expireAgentMachine } from "./agentMachines";
import { verifyAuth } from "./auth";
import { stopProjectBotRuns } from "./botRuns";
import { appError } from "./errors";
import { validateInternalKey } from "./internalKey";
import { pauseForFailedImport } from "./messageQueue";
import { deleteProjectBatch, hideShowcaseEntries } from "./projectCascade";
import { coverUrls } from "./projectPictures";
import { stopProjectReplies } from "./runEndings";
import { bumpEnvGeneration } from "./runtimeHandles";
import { markEntryChanged, unreadCount } from "./showcaseEntry";
import { goingOn } from "./waitingMessages";
import { assertCanCopy, copyProjectFiles, remixProject } from "./projectCopy";
import { userSkillKey } from "../src/features/skills/types";
import { MAX_PROJECT_SKILLS } from "../src/features/skills/limits";
import {
  copyProjectName,
  validateProjectName,
} from "../src/features/projects/utils/project-name";
import { IMPORT_DISPATCH_FAILED } from "../src/features/projects/constants";
import { CREDIT_CAP_ERROR, isCreditCap } from "../src/features/billing/credits";
import { MAX_PROJECT_INSTRUCTIONS_LENGTH } from "../src/features/projects/instructions";
import { validateTheme } from "../src/features/projects/theme";
import { validSetup } from "./projectSetup";
import { acceptedFindingsValidator, askBeforeValidator, projectThemeValidator, setupCommandsValidator, shareOptionsValidator, thinkingEffortValidator } from "./schema";
import {
  assertCanRemixShared,
  assertShareChecked,
  shareChange,
  type ShareOptions,
} from "./shareCheck";
import type { AcceptedFindings } from "../src/features/share/share-findings";
import { countProjectBuilt } from "./stats";
import { recordProjectEvent } from "./activationEvents";
import { lastRunStatuses } from "../src/features/projects/utils/project-status";
import { validShareToken } from "../src/features/share/preview-policy";

/** Env vars and skill settings copied per duplicate; far above real usage. */
const MAX_COPIED_ROWS = 500;

/** Most projects listed for one owner (#53). */
const MAX_PROJECTS_LISTED = 500;

/** Most projects `getPartial` returns, whatever the client asks for (#212). */
const MAX_PARTIAL_PROJECTS = 50;
/** Newest run events read per user for card status (#318); runs older than these get none. */
const MAX_RUN_EVENTS = 200;

/**
 * The caller's project. Projects being deleted count as gone, so they can't
 * be opened, renamed or copied while their data is removed.
 */
export async function getOwnedProject(
  ctx: QueryCtx | MutationCtx,
  id: Id<"projects">,
  ownerId: string,
) {
  const project = await ctx.db.get("projects", id);

  // Typed, so the project page can tell "gone" from other errors (#266).
  if (!project || project.deletingAt !== undefined) {
    throw appError("NOT_FOUND", "Project not found");
  }

  if (project.ownerId !== ownerId) {
    throw appError("FORBIDDEN", "Unauthorized access to this project");
  }

  return project;
}

/**
 * Marks the project's files edited, at most once a minute: every project query
 * reads this row, so each patch re-runs all of them (ADR 0008).
 */
export async function touchProject(ctx: MutationCtx, project: Doc<"projects">) {
  const now = Date.now();
  if (now - project.updatedAt >= 60_000) {
    await ctx.db.patch("projects", project._id, { updatedAt: now });
  }
  await markEntryChanged(ctx, project._id);
}

function assertValidName(name: string) {
  const error = validateProjectName(name);
  if (error) {
    throw appError("INVALID_ARGUMENT", error);
  }
}

/** Sets the project's install, start and build commands and port by hand; none of them means Codenaya picks. */
export const updateSettings = mutation({
  args: {
    id: v.id("projects"),
    settings: setupCommandsValidator,
  },
  handler: async (ctx, args) => {
    const identity = await verifyAuth(ctx);
    await getOwnedProject(ctx, args.id, identity.subject);
    const setup = validSetup(args.settings);

    await ctx.db.patch("projects", args.id, {
      settings: Object.keys(setup).length > 0 ? { ...setup, setBy: "user" } : undefined,
      updatedAt: Date.now(),
    });
  },
});

/** Sets the project's always-on agent instructions; empty text clears them (#299). */
export const updateInstructions = mutation({
  args: {
    id: v.id("projects"),
    instructions: v.string(),
  },
  handler: async (ctx, args) => {
    const identity = await verifyAuth(ctx);
    await getOwnedProject(ctx, args.id, identity.subject);

    const instructions = args.instructions.trim();
    if (instructions.length > MAX_PROJECT_INSTRUCTIONS_LENGTH) {
      throw appError(
        "INVALID_ARGUMENT",
        `Instructions must be at most ${MAX_PROJECT_INSTRUCTIONS_LENGTH} characters`,
      );
    }

    await ctx.db.patch("projects", args.id, {
      instructions: instructions || undefined,
      updatedAt: Date.now(),
    });
  },
});

/** Sets the project's brand theme; no theme clears it (#302). */
export const updateTheme = mutation({
  args: {
    id: v.id("projects"),
    theme: v.optional(projectThemeValidator),
  },
  handler: async (ctx, args) => {
    const identity = await verifyAuth(ctx);
    await getOwnedProject(ctx, args.id, identity.subject);

    const theme = args.theme && {
      ...args.theme,
      primary: args.theme.primary.toLowerCase(),
      accent: args.theme.accent.toLowerCase(),
    };
    const error = theme && validateTheme(theme);
    if (error) throw appError("INVALID_ARGUMENT", error);

    await ctx.db.patch("projects", args.id, { theme, updatedAt: Date.now() });
  },
});

/** Sets what the agent asks the owner about first; absent means nothing (unsupervised). A run under way keeps its own. */
export const setAskBefore = mutation({
  args: {
    id: v.id("projects"),
    askBefore: v.optional(askBeforeValidator),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const identity = await verifyAuth(ctx);
    await getOwnedProject(ctx, args.id, identity.subject);

    await ctx.db.patch("projects", args.id, { askBefore: args.askBefore, updatedAt: Date.now() });
    return null;
  },
});

/** Sets whether runs list what they have to prove and check it, which uses more credits. A run under way keeps its own. */
export const setProof = mutation({
  args: { id: v.id("projects"), proof: v.boolean() },
  returns: v.null(),
  handler: async (ctx, { id, proof }) => {
    const identity = await verifyAuth(ctx);
    await getOwnedProject(ctx, id, identity.subject);

    await ctx.db.patch("projects", id, { proof: proof || undefined, updatedAt: Date.now() });
    return null;
  },
});

/** Sets the most credits one run may use; absent means no limit. A run under way keeps its own. */
export const setRunCreditLimit = mutation({
  args: {
    id: v.id("projects"),
    credits: v.optional(v.number()),
  },
  returns: v.null(),
  handler: async (ctx, { id, credits }) => {
    const identity = await verifyAuth(ctx);
    await getOwnedProject(ctx, id, identity.subject);
    if (credits !== undefined && !isCreditCap(credits)) {
      throw appError("INVALID_ARGUMENT", CREDIT_CAP_ERROR);
    }

    await ctx.db.patch("projects", id, { runCreditLimit: credits, updatedAt: Date.now() });
    return null;
  },
});

/** Sets how hard the agent thinks; absent means the model's own default. A run under way keeps its own. */
export const setThinkingEffort = mutation({
  args: {
    id: v.id("projects"),
    effort: v.optional(thinkingEffortValidator),
  },
  returns: v.null(),
  handler: async (ctx, { id, effort }) => {
    const identity = await verifyAuth(ctx);
    await getOwnedProject(ctx, id, identity.subject);

    await ctx.db.patch("projects", id, { thinkingEffort: effort, updatedAt: Date.now() });
    return null;
  },
});

export const create = mutation({
  args: {
    name: v.string(),
  },
  handler: async (ctx, args) => {
    const identity = await verifyAuth(ctx);

    const projectId = await ctx.db.insert("projects", {
      name: args.name,
      ownerId: identity.subject,
      updatedAt: Date.now(),
    });
    await countProjectBuilt(ctx);
    await recordProjectEvent(ctx, projectId, {
      name: "project_created",
      props: { source: "dashboard" },
    });

    return projectId;
  },
});

export const getPartial = query({
  args: {
    limit: v.number(),
  },
  handler: async (ctx, args) => {
    const identity = await verifyAuth(ctx);

    return await ctx.db
      .query("projects")
      .withIndex("by_owner", (q) => q.eq("ownerId", identity.subject))
      .order("desc")
      .filter((q) => q.eq(q.field("deletingAt"), undefined))
      .filter((q) => q.eq(q.field("archivedAt"), undefined))
      .take(Math.min(Math.max(Math.floor(args.limit), 1), MAX_PARTIAL_PROJECTS));
  },
});

/**
 * The user's projects, each with optional `published`, `unreadComments`,
 * `lastRun`, `runFinishedAt` and `coverUrl` for its dashboard card (#318). All come from a fixed number
 * of reads per user, not per project.
 */
export const get = query({
  args: {},
  handler: async (ctx) => {
    const identity = await verifyAuth(ctx);
    const userId = identity.subject;

    const projects = await ctx.db
      .query("projects")
      .withIndex("by_owner", (q) => q.eq("ownerId", userId))
      .order("desc")
      .filter((q) => q.eq(q.field("deletingAt"), undefined))
      .filter((q) => q.eq(q.field("archivedAt"), undefined))
      .take(MAX_PROJECTS_LISTED);

    // shortcut: reads whole showcase rows, so a view of a published project
    // re-runs its owner's list; add a by_owner_and_status index if that shows up.
    const showcase = await ctx.db
      .query("showcaseProjects")
      .withIndex("by_owner", (q) => q.eq("ownerId", userId))
      .take(MAX_PROJECTS_LISTED);
    const published = new Map(
      showcase.filter((entry) => entry.status === "published").map((entry) => [entry.projectId, entry]),
    );

    const runEvents = (name: "run_started" | "run_finished") =>
      ctx.db
        .query("activationEvents")
        .withIndex("by_userId_and_name_and_at", (q) => q.eq("userId", userId).eq("name", name))
        .order("desc")
        .take(MAX_RUN_EVENTS);
    const started = await runEvents("run_started");
    const finished = (await runEvents("run_finished")).flatMap((event) =>
      event.name === "run_finished"
        ? [{ projectId: event.projectId, at: event.at, outcome: event.props.outcome, quiet: event.props.quiet }]
        : [],
    );
    const lastRun = lastRunStatuses(started, finished);
    // Read newest first and a Map keeps the last entry per key, so fill it oldest first.
    // A bot's run with nothing to report is no news for the card.
    const finishedAt = new Map(finished.filter((run) => !run.quiet).reverse().map((run) => [run.projectId, run.at]));

    const covers = await coverUrls(ctx, userId, MAX_PROJECTS_LISTED);

    // Unset rather than false/absent values, so older clients see the same docs.
    return projects.map((project) => {
      const entry = published.get(project._id);
      return {
        ...project,
        published: entry ? true : undefined,
        unreadComments: entry && unreadCount(entry),
        lastRun: lastRun.get(project._id),
        runFinishedAt: finishedAt.get(project._id),
        coverUrl: covers.get(project._id),
      };
    });
  },
});

/** Archived projects, newest archive first. Opening one still uses `getById`. */
export const listArchived = query({
  args: {},
  handler: async (ctx) => {
    const identity = await verifyAuth(ctx);
    const projects = await ctx.db
      .query("projects")
      .withIndex("by_owner", (q) => q.eq("ownerId", identity.subject))
      .order("desc")
      .filter((q) => q.eq(q.field("deletingAt"), undefined))
      .filter((q) => q.neq(q.field("archivedAt"), undefined))
      .take(MAX_PROJECTS_LISTED);
    return projects.sort((a, b) => (b.archivedAt ?? 0) - (a.archivedAt ?? 0));
  },
});

export const archive = mutation({
  args: { id: v.id("projects") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const identity = await verifyAuth(ctx);
    const project = await getOwnedProject(ctx, args.id, identity.subject);
    if (project.archivedAt !== undefined) return null;
    if (await runningAgent(ctx, project._id)) {
      throw appError("CONFLICT", "An agent is working in this project. Wait for it to finish, then archive.");
    }
    // Between a goal's rounds, or while an import runs, nothing works yet but something will.
    if (await goingOn(ctx, project._id).first()) {
      throw appError("CONFLICT", "A waiting message is about to start in this project. Remove it or wait for its run to finish, then archive.");
    }
    await ctx.db.patch("projects", project._id, { archivedAt: Date.now() });
    return null;
  },
});

export const unarchive = mutation({
  args: { id: v.id("projects") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const identity = await verifyAuth(ctx);
    const project = await getOwnedProject(ctx, args.id, identity.subject);
    if (project.archivedAt === undefined) return null;
    await ctx.db.patch("projects", project._id, { archivedAt: undefined });
    return null;
  },
});

export const getById = query({
  args: {
    id: v.id("projects")
  },
  handler: async (ctx, args) => {
    const identity = await verifyAuth(ctx);

    return await getOwnedProject(ctx, args.id, identity.subject);
  },
});

export const rename = mutation({
  args: {
    id: v.id("projects"),
    name: v.string(),
  },
  handler: async (ctx, args) => {
    const identity = await verifyAuth(ctx);
    await getOwnedProject(ctx, args.id, identity.subject);

    const name = args.name.trim();
    assertValidName(name);

    await ctx.db.patch("projects", args.id, {
      name,
      // A chosen name is never replaced by a generated title (#288).
      nameSource: undefined,
      updatedAt: Date.now(),
    });
  },
});

/**
 * Copies a project into a new one named "<name> (copy)": files, settings,
 * instructions, theme, supervision, sandbox choice and project skills with their enabled states.
 * All env vars, secret files, conversations and integrations stay with the original.
 */
export const duplicate = mutation({
  args: {
    id: v.id("projects"),
  },
  handler: async (ctx, args) => {
    const identity = await verifyAuth(ctx);
    const source = await getOwnedProject(ctx, args.id, identity.subject);
    await assertCanCopy(ctx, identity.subject);

    const newProjectId = await ctx.db.insert("projects", {
      name: copyProjectName(source.name),
      ownerId: source.ownerId,
      settings: source.settings,
      instructions: source.instructions,
      theme: source.theme,
      askBefore: source.askBefore,
      runCreditLimit: source.runCreditLimit,
      thinkingEffort: source.thinkingEffort,
      proof: source.proof,
      sandboxChoice: source.sandboxChoice,
      updatedAt: Date.now(),
    });
    await countProjectBuilt(ctx);
    await recordProjectEvent(ctx, newProjectId, {
      name: "project_created",
      props: { source: "duplicate" },
    });

    await copyProjectFiles(ctx, source._id, newProjectId);

    await copyProjectConfiguration(ctx, source._id, newProjectId);

    return newProjectId;
  },
});

/** Shared project skills and enabled states; copies start with no environment variables. */
async function copyProjectConfiguration(
  ctx: MutationCtx,
  sourceId: Id<"projects">,
  newProjectId: Id<"projects">,
) {
  // Project skills get new ids, so their settings keys are remapped.
  const skillKeyMap = new Map<string, string>();
  const skills = await ctx.db
    .query("skills")
    .withIndex("by_project", (q) => q.eq("projectId", sourceId))
    .take(MAX_PROJECT_SKILLS);
  for (const skill of skills) {
    const newSkillId = await ctx.db.insert("skills", {
      ownerId: skill.ownerId,
      projectId: newProjectId,
      name: skill.name,
      description: skill.description,
      body: skill.body,
      source: skill.source,
      sourceUrl: skill.sourceUrl,
      updatedAt: Date.now(),
    });
    skillKeyMap.set(userSkillKey(skill._id), userSkillKey(newSkillId));
  }

  const settings = await ctx.db
    .query("projectSkillSettings")
    .withIndex("by_project", (q) => q.eq("projectId", sourceId))
    .take(MAX_COPIED_ROWS);
  for (const setting of settings) {
    await ctx.db.insert("projectSkillSettings", {
      projectId: newProjectId,
      ownerId: setting.ownerId,
      skillKey: skillKeyMap.get(setting.skillKey) ?? setting.skillKey,
      enabled: setting.enabled,
      updatedAt: Date.now(),
    });
  }
}

/** Branch from saved files without changing the source, even during a run. */
export const forkFromCheckpoint = mutation({
  args: { checkpointId: v.id("checkpoints") },
  returns: v.id("projects"),
  handler: async (ctx, { checkpointId }) => {
    const identity = await verifyAuth(ctx);
    const checkpoint = await ctx.db.get("checkpoints", checkpointId);
    if (!checkpoint) throw appError("NOT_FOUND", "Checkpoint not found");
    const source = await getOwnedProject(ctx, checkpoint.projectId, identity.subject);
    await assertCanCopy(ctx, identity.subject);
    const newProjectId = await ctx.db.insert("projects", {
      name: copyProjectName(source.name, " (fork)"),
      ownerId: source.ownerId,
      settings: source.settings,
      instructions: source.instructions,
      theme: source.theme,
      askBefore: source.askBefore,
      runCreditLimit: source.runCreditLimit,
      thinkingEffort: source.thinkingEffort,
      proof: source.proof,
      sandboxChoice: source.sandboxChoice,
      updatedAt: Date.now(),
    });
    await countProjectBuilt(ctx);
    await recordProjectEvent(ctx, newProjectId, {
      name: "project_created",
      props: { source: "duplicate" },
    });
    await copyCheckpointFiles(ctx, checkpointId, newProjectId);
    await copyProjectConfiguration(ctx, source._id, newProjectId);
    return newProjectId;
  },
});

/** The project a share token opens, unless the link was revoked or the project is being deleted. */
export async function getSharedProject(ctx: QueryCtx, token: string) {
  if (!validShareToken(token)) return null;
  const project = await ctx.db
    .query("projects")
    .withIndex("by_shareToken", (q) => q.eq("shareToken", token))
    .first();
  return project && project.deletingAt === undefined && project.shareEnabled !== false ? project : null;
}

/**
 * Turns on the project's public website link and returns its token; an
 * existing link is kept. An action, because mutations run on seeded (replayable)
 * randomness and a token must be unpredictable.
 */
export const createShareLink = action({
  args: {
    projectId: v.id("projects"),
    options: v.optional(shareOptionsValidator),
    /** What the owner was shown when they chose "Continue anyway" in the scan dialog. */
    acceptedFindings: v.optional(acceptedFindingsValidator),
  },
  returns: v.string(),
  handler: async (ctx, args): Promise<string> => {
    const identity = await verifyAuth(ctx);
    const token = Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) =>
      byte.toString(16).padStart(2, "0"),
    ).join("");
    return await ctx.runMutation(internal.projects.setShareToken, {
      ...args,
      ownerId: identity.subject,
      token,
    });
  },
});

/**
 * Saves share options and, with `token`, turns the link on, in one
 * transaction: a refused scan changes nothing.
 */
async function saveShare(
  ctx: MutationCtx,
  project: Doc<"projects">,
  { options, token, accepted }: { options?: ShareOptions; token?: string; accepted?: AcceptedFindings },
) {
  const { takesSnapshot, needsCheck } = shareChange(project, options, token !== undefined);
  const next: Partial<Doc<"projects">> = token ? { shareToken: token, shareEnabled: true } : {};
  if (options) {
    next.shareMode = options.mode;
    next.shareKeepLiveMinutes = options.minutes;
    next.shareKeepLiveUntil = options.minutes ? Date.now() + options.minutes * 60_000 : undefined;
    next.shareCheckpointId = options.mode === "latest" ? undefined
      : takesSnapshot ? await createCheckpoint(ctx, { projectId: project._id, label: "Shared version" })
      : project.shareCheckpointId;
  }
  const shared = { ...project, ...next };
  if (needsCheck) next.shareSecretScanAcknowledged = await assertShareChecked(ctx, shared, accepted);
  await ctx.db.patch("projects", project._id, next);
  if (project.shareCheckpointId && shared.shareCheckpointId !== project.shareCheckpointId) {
    const old = await ctx.db.get("checkpoints", project.shareCheckpointId);
    if (old) await deleteCheckpoint(ctx, old);
  }
}

/** Turns the owner's link on, storing `token` unless the project already has one; returns the token in use. */
export const setShareToken = internalMutation({
  args: {
    projectId: v.id("projects"),
    ownerId: v.string(),
    token: v.string(),
    options: v.optional(shareOptionsValidator),
    acceptedFindings: v.optional(acceptedFindingsValidator),
  },
  returns: v.string(),
  handler: async (ctx, args) => {
    const project = await getOwnedProject(ctx, args.projectId, args.ownerId);
    const token = project.shareToken ?? args.token;
    await saveShare(ctx, project, { options: args.options, token, accepted: args.acceptedFindings });
    return token;
  },
});

/** Disable access while retaining the slug and version for an explicit re-enable. */
export const revokeShareLink = mutation({
  args: { projectId: v.id("projects") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const identity = await verifyAuth(ctx);
    await getOwnedProject(ctx, args.projectId, identity.subject);
    await ctx.db.patch("projects", args.projectId, { shareEnabled: false, shareKeepLiveUntil: undefined });
    return null;
  },
});

/** Public metadata only. The former file endpoints deliberately disclose no code. */
export const getShared = query({
  args: { token: v.string() },
  returns: v.union(v.null(), v.object({ name: v.string() })),
  handler: async (ctx, { token }) => {
    const project = await getSharedProject(ctx, token);
    return project ? { name: project.name } : null;
  },
});

/** Retired, including for callers that still know a file id. */
export const getSharedFile = query({
  args: { token: v.string(), fileId: v.id("files") },
  returns: v.null(),
  handler: async () => null,
});

export const configureShare = mutation({
  args: {
    projectId: v.id("projects"),
    ...shareOptionsValidator.fields,
    acceptedFindings: v.optional(acceptedFindingsValidator),
  },
  returns: v.null(),
  handler: async (ctx, { projectId, acceptedFindings, ...options }) => {
    const identity = await verifyAuth(ctx);
    const project = await getOwnedProject(ctx, projectId, identity.subject);
    await saveShare(ctx, project, { options, accepted: acceptedFindings });
    return null;
  },
});

/** Remix from a share link: copies the shared files into a new project of the signed-in user. */
export const remixShared = mutation({
  args: { token: v.string() },
  returns: v.id("projects"),
  handler: async (ctx, args) => {
    const identity = await verifyAuth(ctx);
    const project = await getSharedProject(ctx, args.token);
    if (!project) throw appError("NOT_FOUND", "Project not found");
    // Before the check, so a caller past the limit can't keep starting scans.
    await assertCanCopy(ctx, identity.subject);
    // Checked here, not on save: saves are far more frequent than copies.
    await assertCanRemixShared(ctx, project);
    if (project.shareMode !== "snapshot" || !project.shareCheckpointId) {
      return await remixProject(ctx, project._id, identity.subject, `${project.name} (imported)`);
    }
    const id = await ctx.db.insert("projects", { name: `${project.name} (imported)`, ownerId: identity.subject, updatedAt: Date.now() });
    await countProjectBuilt(ctx);
    await recordProjectEvent(ctx, id, {
      name: "project_created",
      props: { source: "remix" },
    });
    await copyCheckpointFiles(ctx, project.shareCheckpointId, id);
    return id;
  },
});

/**
 * Deletes a project and everything in it. The project disappears at once
 * (`deletingAt`); its data is removed in batches by `deleteBatch`.
 */
export const remove = mutation({
  args: {
    id: v.id("projects"),
  },
  handler: async (ctx, args) => {
    const identity = await verifyAuth(ctx);
    await getOwnedProject(ctx, args.id, identity.subject);

    await ctx.db.patch("projects", args.id, { deletingAt: Date.now() });
    await hideShowcaseEntries(ctx, args.id);
    await stopProjectBotRuns(ctx, args.id);
    await stopProjectReplies(ctx, args.id);
    await bumpEnvGeneration(ctx, args.id);
    await expireAgentMachine(ctx, args.id);
    await ctx.scheduler.runAfter(0, internal.projects.deleteBatch, {
      id: args.id,
    });
  },
});

/** One bounded batch of a project deletion; reschedules itself until done. */
export const deleteBatch = internalMutation({
  args: {
    id: v.id("projects"),
  },
  handler: async (ctx, args) => {
    const project = await ctx.db.get("projects", args.id);
    if (!project) return;

    if (!(await deleteProjectBatch(ctx, args.id))) {
      await ctx.scheduler.runAfter(Math.max(0, (project.publicPreview?.until ?? 0) - Date.now()), internal.projects.deleteBatch, {
        id: args.id,
      });
    }
  },
});
/**
 * Whether a conversation's project still needs its first build: seeded and not
 * yet built (#338), or with no files at all. Auto routing (#322) sends it to the
 * build model. The caller checks ownership; the answer only picks a model.
 */
export const conversationNeedsFirstBuildForServer = query({
  args: { internalKey: v.string(), conversationId: v.id("conversations") },
  returns: v.boolean(),
  handler: async (ctx, { internalKey, conversationId }) => {
    validateInternalKey(internalKey);
    const conversation = await ctx.db.get("conversations", conversationId);
    const project = conversation && (await ctx.db.get("projects", conversation.projectId));
    if (!project) return true;
    if (project.firstBuildPending === true) return true;
    const file = await ctx.db
      .query("files")
      .withIndex("by_project", (q) => q.eq("projectId", project._id))
      .first();
    return file === null;
  },
});

/**
 * Ends a seeded project's first build (#338): called by the agent run that
 * wrote files and finished. Failed, cancelled, plan and Q&A runs leave it set.
 * True when this call ended it, so that run gets the ship card (#341).
 */
export const completeFirstBuild = mutation({
  args: { internalKey: v.string(), projectId: v.id("projects") },
  returns: v.boolean(),
  handler: async (ctx, { internalKey, projectId }) => {
    validateInternalKey(internalKey);
    const project = await ctx.db.get("projects", projectId);
    if (!project?.firstBuildPending) return false;
    await ctx.db.patch("projects", projectId, { firstBuildPending: undefined });
    return true;
  },
});

/** True when the import already finished, is being deleted, or has written a file or folder. */
const importAlreadyStarted = async (ctx: MutationCtx, project: Doc<"projects">) => {
  if (project.deletingAt) return true;
  if (project.importStatus !== "importing") return true;
  const file = await ctx.db
    .query("files")
    .withIndex("by_project", (q) => q.eq("projectId", project._id))
    .first();
  return file !== null;
};

const markImportDispatchFailed = async (ctx: MutationCtx, projectId: Id<"projects">) => {
  await ctx.db.patch("projects", projectId, {
    importStatus: "failed",
    importError: IMPORT_DISPATCH_FAILED,
    updatedAt: Date.now(),
  });
  await pauseForFailedImport(ctx, projectId, IMPORT_DISPATCH_FAILED);
};

/**
 * After `inngest.send` throws: if the job already ended or wrote a file,
 * leave the project alone. Otherwise mark the dispatch failed so a late job
 * can stop. One mutation, so a completed import cannot be overwritten.
 */
export const settleImportDispatch = mutation({
  args: { internalKey: v.string(), projectId: v.id("projects") },
  returns: v.object({ started: v.boolean() }),
  handler: async (ctx, { internalKey, projectId }) => {
    validateInternalKey(internalKey);
    const project = await ctx.db.get("projects", projectId);
    if (!project) throw appError("NOT_FOUND", "Project not found");
    if (await importAlreadyStarted(ctx, project)) return { started: true };
    await markImportDispatchFailed(ctx, projectId);
    return { started: false };
  },
});

/**
 * Inngest has the import event, so the job owns the end state from here.
 * Without this, a queued or still downloading import would be failed.
 * The route and every attempt of the job call it, so a check that already ran
 * or was cancelled is left alone: cancelling it again can throw.
 */
export const confirmImportDispatch = mutation({
  args: { internalKey: v.string(), dispatchCheckId: v.id("_scheduled_functions") },
  returns: v.null(),
  handler: async (ctx, { internalKey, dispatchCheckId }) => {
    validateInternalKey(internalKey);
    const check = await ctx.db.system.get("_scheduled_functions", dispatchCheckId);
    if (check?.state.kind === "pending") await ctx.scheduler.cancel(dispatchCheckId);
    return null;
  },
});

/**
 * Fires after IMPORT_STUCK_CHECK_MS unless the route or the job confirmed the dispatch.
 * Same end state as settleImportDispatch, including when the route could not
 * reach Convex after send threw.
 */
export const failUnstartedImport = internalMutation({
  args: { projectId: v.id("projects") },
  returns: v.null(),
  handler: async (ctx, { projectId }) => {
    const project = await ctx.db.get("projects", projectId);
    if (!project) return null;
    if (await importAlreadyStarted(ctx, project)) return null;
    await markImportDispatchFailed(ctx, projectId);
    return null;
  },
});
