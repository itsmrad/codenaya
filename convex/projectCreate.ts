import { v } from "convex/values";

import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { mutation } from "./_generated/server";
import { claimStartImages } from "./chatImages";
import { validateInternalKey } from "./internalKey";
import { projectSourceValidator, runModelValidator, styleWorldValidator } from "./schema";
import { planSeedTree } from "../src/features/templates/seed-files";

/**
 * A new project with its conversation, seed files and first messages in one
 * transaction, so a failure leaves nothing behind.
 *
 * It calls the single-step mutations rather than repeating their writes: a
 * nested mutation joins this transaction, and counters, activation events and
 * write checks stay in one place.
 */
export const createSeededProject = mutation({
  args: {
    internalKey: v.string(),
    projectName: v.string(),
    conversationTitle: v.string(),
    ownerId: v.string(),
    source: projectSourceValidator,
    nameSource: v.optional(v.literal("generated")),
    designKit: v.optional(v.string()),
    styleWorld: v.optional(styleWorldValidator),
    files: v.array(v.object({ path: v.string(), content: v.string() })),
    // The first prompt and how to run it; an instant template has neither (#362).
    message: v.optional(
      v.object({
        content: v.string(),
        // Uploads from `chatImages.generateStartUploadUrl`.
        images: v.optional(v.array(v.id("_storage"))),
        runModel: v.optional(runModelValidator),
        mode: v.optional(v.union(v.literal("plan"), v.literal("swarm"))),
      }),
    ),
  },
  returns: v.object({
    projectId: v.id("projects"),
    conversationId: v.id("conversations"),
    /** The reply's placeholder, to dispatch; null without a `message`. */
    assistantMessageId: v.union(v.id("messages"), v.null()),
  }),
  handler: async (
    ctx,
    { files, message, ...project },
  ): Promise<{
    projectId: Id<"projects">;
    conversationId: Id<"conversations">;
    assistantMessageId: Id<"messages"> | null;
  }> => {
    const { internalKey } = project;
    validateInternalKey(internalKey);

    const { projectId, conversationId }: { projectId: Id<"projects">; conversationId: Id<"conversations"> } =
      await ctx.runMutation(api.system.createProjectWithConversation, {
        ...project,
        // Seeded here, so package.json can't mark the first build (#338).
        ...(message ? { firstBuildPending: true } : {}),
      });

    const { folders, filesByFolder } = planSeedTree(files);
    const folderIds = new Map<string, Id<"files">>();
    for (const path of folders) {
      const parts = path.split("/");
      const name = parts.pop()!;
      const folderId: Id<"files"> = await ctx.runMutation(api.system.createFolder, {
        internalKey,
        projectId,
        name,
        parentId: folderIds.get(parts.join("/")),
      });
      folderIds.set(path, folderId);
    }
    for (const [folder, batch] of filesByFolder) {
      await ctx.runMutation(api.system.createFiles, {
        internalKey,
        projectId,
        parentId: folderIds.get(folder),
        files: batch,
      });
    }

    if (!message) return { projectId, conversationId, assistantMessageId: null };

    const chat = { internalKey, conversationId, projectId };
    const images = message.images ?? [];
    await claimStartImages(ctx, images, { projectId, ownerId: project.ownerId });
    await ctx.runMutation(api.system.createMessage, {
      ...chat,
      role: "user",
      content: message.content,
      ...(images.length ? { images, ownerId: project.ownerId } : {}),
    });
    const assistantMessageId: Id<"messages"> = await ctx.runMutation(api.system.createMessage, {
      ...chat,
      role: "assistant",
      content: "",
      status: "processing",
      runModel: message.runModel,
      mode: message.mode,
    });

    return { projectId, conversationId, assistantMessageId };
  },
});
