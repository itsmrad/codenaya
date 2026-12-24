import { v } from "convex/values";

import { mutation, type MutationCtx } from "./_generated/server";
import type { Id } from "./_generated/dataModel";
import { appError } from "./errors";
import { validateInternalKey } from "./internalKey";
import { setupCommandsValidator } from "./schema";
import { detectCredential } from "../src/features/integrations/credential-guard";
import { cleanSetup, setupKey, type SetupCommands } from "../src/features/sandbox-preview/utils/project-setup";

/** The setup without its empty fields; throws when a command or the port can't be used. */
export function validSetup(input: SetupCommands) {
  const cleaned = cleanSetup(input);
  if ("error" in cleaned) throw appError("INVALID_ARGUMENT", cleaned.error);
  const { installCommand, devCommand, buildCommand } = cleaned.setup;
  if ([installCommand, devCommand, buildCommand].some((command) => command && detectCredential(command).detected)) {
    throw appError("INVALID_ARGUMENT", "A command can't hold a key or password. Add it under Environment variables");
  }
  return cleaned.setup;
}

/** For server code that already knows whose project it is. */
async function getProject(ctx: MutationCtx, id: Id<"projects">) {
  const project = await ctx.db.get("projects", id);
  if (!project || project.deletingAt !== undefined) throw appError("NOT_FOUND", "Project not found");
  return project;
}

/** Saves a setup the agent saw work. One the owner set by hand is never replaced. */
export const saveTested = mutation({
  args: { internalKey: v.string(), projectId: v.id("projects"), setup: setupCommandsValidator },
  returns: v.union(v.literal("saved"), v.literal("set_by_user")),
  handler: async (ctx, args) => {
    validateInternalKey(args.internalKey);
    const project = await getProject(ctx, args.projectId);
    const setup = validSetup(args.setup);
    if (project.settings?.setBy === "user") return "set_by_user" as const;
    await ctx.db.patch("projects", project._id, {
      settings: { ...setup, setBy: "agent", workedAt: Date.now() },
      updatedAt: Date.now(),
    });
    return "saved" as const;
  },
});

/** Notes that the preview just started with `setup`, unless it was changed meanwhile. */
export const recordWorked = mutation({
  args: { internalKey: v.string(), projectId: v.id("projects"), setup: setupCommandsValidator },
  returns: v.null(),
  handler: async (ctx, args) => {
    validateInternalKey(args.internalKey);
    const { _id, settings } = await getProject(ctx, args.projectId);
    if (settings?.setBy && setupKey(settings) === setupKey(args.setup)) {
      await ctx.db.patch("projects", _id, { settings: { ...settings, workedAt: Date.now() } });
    }
    return null;
  },
});
