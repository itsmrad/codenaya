import { v } from "convex/values";

import { DEFAULT_AGENT_MODEL_ID } from "../src/features/conversations/agent-models";
import { AI_PROVIDERS, CHATGPT_PROVIDER, IMAGES_PER_RUN_OPTIONS, MAX_MODEL_ID_LENGTH, type ProviderModel, modelIdsFor } from "../src/features/ai-providers/registry";
import { Doc, Id } from "./_generated/dataModel";
import { MutationCtx, QueryCtx, mutation, query } from "./_generated/server";
import { verifyAuth } from "./auth";
import { appError } from "./errors";
import { validateInternalKey } from "./internalKey";
import { assertRunWriting } from "./runWrites";

/**
 * User-facing BYOK functions. Keys are created and tested by the Next.js
 * routes under `/api/ai-providers`, which hold the KEK; nothing the browser can
 * call writes or returns key material, and there is deliberately no way to
 * reveal a key.
 */

/** Bound on keys returned; far above what anyone needs. */
const MAX_KEYS_LISTED = 100;

/** Key fields that are safe to send to the browser. */
export interface AiProviderKeySummary {
  _id: Id<"aiProviderKeys">;
  provider: Doc<"aiProviderKeys">["provider"];
  label: string;
  baseUrl?: string;
  modelIds?: string[];
  /** A ChatGPT account's models. */
  models?: ProviderModel[];
  maskedPreview: string;
  fingerprint?: string;
  status: Doc<"aiProviderKeys">["status"];
  lastTestedAt?: number;
  /** Pictures the agent may make on this key in one run. Unset is off. */
  imagesPerRun?: number;
}

/**
 * Explicit allowlist rather than stripping sealed fields, so a field added to
 * the schema later cannot leak to the client by default.
 */
export function toKeySummary(doc: Doc<"aiProviderKeys">): AiProviderKeySummary {
  return {
    _id: doc._id,
    provider: doc.provider,
    label: doc.label,
    baseUrl: doc.baseUrl,
    modelIds: doc.modelIds,
    models: doc.models,
    maskedPreview: doc.maskedPreview,
    fingerprint: doc.fingerprint,
    status: doc.status,
    lastTestedAt: doc.lastTestedAt,
    imagesPerRun: doc.imagesPerRun,
  };
}

async function assertKeyOwner(
  ctx: QueryCtx | MutationCtx,
  keyId: Id<"aiProviderKeys">,
  userId: string,
): Promise<Doc<"aiProviderKeys">> {
  const key = await ctx.db.get("aiProviderKeys", keyId);
  if (!key || key.userId !== userId) {
    throw appError("NOT_FOUND", "AI provider key not found");
  }
  return key;
}

/** Refuses a model its provider doesn't offer, or a key that isn't the user's. */
export async function assertModelChoice(
  ctx: QueryCtx | MutationCtx,
  { keyId, modelId }: { keyId?: Id<"aiProviderKeys">; modelId: string },
  userId: string,
) {
  const allowed = keyId
    ? modelIdsFor(await assertKeyOwner(ctx, keyId, userId)).includes(modelId)
    : // The platform's models depend on the Next env; a stale id falls back there.
      modelId.length > 0 && modelId.length <= MAX_MODEL_ID_LENGTH;
  if (!allowed) {
    throw appError("INVALID_ARGUMENT", "Model is not available for this provider");
  }
}

const getPreferencesRow = (ctx: QueryCtx, userId: string) =>
  ctx.db
    .query("userAiPreferences")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .unique();

/** The signed-in user's keys, newest first. */
export const list = query({
  args: {},
  handler: async (ctx): Promise<AiProviderKeySummary[]> => {
    const identity = await verifyAuth(ctx);

    const keys = await ctx.db
      .query("aiProviderKeys")
      .withIndex("by_user", (q) => q.eq("userId", identity.subject))
      .order("desc")
      .take(MAX_KEYS_LISTED);

    return keys.map(toKeySummary);
  },
});

/** Deletes a key. A default that pointed at it falls back to the platform. */
async function deleteKey(ctx: MutationCtx, { _id: keyId, userId }: Doc<"aiProviderKeys">) {
  await ctx.db.delete("aiProviderKeys", keyId);

  const preferences = await getPreferencesRow(ctx, userId);
  if (preferences?.defaultKeyId === keyId) {
    await ctx.db.patch("userAiPreferences", preferences._id, {
      defaultKeyId: undefined,
      defaultModelId: DEFAULT_AGENT_MODEL_ID,
      updatedAt: Date.now(),
    });
  }
}

export const remove = mutation({
  args: { keyId: v.id("aiProviderKeys") },
  handler: async (ctx, { keyId }) => {
    const identity = await verifyAuth(ctx);
    const key = await assertKeyOwner(ctx, keyId, identity.subject);
    // Only the Next server can open its tokens, and so end the session at OpenAI.
    if (key.provider === CHATGPT_PROVIDER) {
      throw appError("INVALID_ARGUMENT", "Disconnect ChatGPT instead of deleting it");
    }
    await deleteKey(ctx, key);
  },
});

/** The default model. No `defaultKeyId` means the Codenaya platform key. */
export const getPreferences = query({
  args: {},
  handler: async (ctx) => {
    const identity = await verifyAuth(ctx);

    const preferences = await getPreferencesRow(ctx, identity.subject);
    return {
      defaultKeyId: preferences?.defaultKeyId ?? null,
      defaultModelId: preferences?.defaultModelId ?? DEFAULT_AGENT_MODEL_ID,
    };
  },
});

/**
 * Sets the default model, on one of the user's keys or (without a key) on the
 * platform. The model must be one the chosen provider offers.
 */
export const setPreferences = mutation({
  args: {
    defaultKeyId: v.optional(v.id("aiProviderKeys")),
    defaultModelId: v.string(),
  },
  handler: async (ctx, { defaultKeyId, defaultModelId }) => {
    const identity = await verifyAuth(ctx);

    await assertModelChoice(ctx, { keyId: defaultKeyId, modelId: defaultModelId }, identity.subject);

    const preferences = await getPreferencesRow(ctx, identity.subject);
    const fields = { defaultKeyId, defaultModelId, updatedAt: Date.now() };

    if (preferences) {
      await ctx.db.patch("userAiPreferences", preferences._id, fields);
    } else {
      await ctx.db.insert("userAiPreferences", {
        userId: identity.subject,
        ...fields,
      });
    }
  },
});

// ─── ChatGPT accounts (ADR 0025) ───
//
// A user has at most one. The Next server signs in, seals the tokens and
// refreshes them; these functions only keep the row.

const sealedTokens = {
  secretRef: v.string(),
  kekProvider: v.string(),
  kekKeyId: v.string(),
  wrappedDek: v.string(),
  ciphertext: v.string(),
  iv: v.string(),
  authTag: v.string(),
};

const chatGptRow = (ctx: QueryCtx, userId: string) =>
  ctx.db
    .query("aiProviderKeys")
    .withIndex("by_user_and_provider", (q) => q.eq("userId", userId).eq("provider", CHATGPT_PROVIDER))
    .unique();

/** The user's ChatGPT row with its sealed tokens. */
export const getChatGpt = query({
  args: { internalKey: v.string(), userId: v.string() },
  handler: async (ctx, { internalKey, userId }): Promise<Doc<"aiProviderKeys"> | null> => {
    validateInternalKey(internalKey);
    return await chatGptRow(ctx, userId);
  },
});

/** Stores a finished sign-in. Another account than the connected one changes nothing. */
export const saveChatGpt = mutation({
  args: {
    internalKey: v.string(),
    userId: v.string(),
    /** The account's email, or a stand-in: what the owner sees. */
    account: v.string(),
    subject: v.string(),
    clientId: v.string(),
    accessExpiresAt: v.number(),
    models: v.array(v.object({ id: v.string(), label: v.string() })),
    ...sealedTokens,
  },
  returns: v.union(v.literal("saved"), v.literal("other_account")),
  handler: async (ctx, { internalKey, userId, account, subject, clientId, accessExpiresAt, models, ...sealed }) => {
    validateInternalKey(internalKey);
    const existing = await chatGptRow(ctx, userId);
    if (existing && existing.chatgpt?.subject !== subject) return "other_account";

    const now = Date.now();
    const fields = {
      ...sealed,
      models,
      maskedPreview: account,
      // Without a lease: a refresh under way can't put the old tokens back.
      chatgpt: { subject, clientId, accessExpiresAt },
      status: "active" as const,
      statusMessage: undefined,
      lastTestedAt: now,
      updatedAt: now,
    };
    if (existing) await ctx.db.patch("aiProviderKeys", existing._id, fields);
    else {
      await ctx.db.insert("aiProviderKeys", {
        ...fields, userId, provider: CHATGPT_PROVIDER, label: AI_PROVIDERS[CHATGPT_PROVIDER].label, createdAt: now,
      });
    }
    return "saved";
  },
});

/** Stores what OpenAI lists for the account now. */
export const setChatGptModels = mutation({
  args: {
    internalKey: v.string(),
    keyId: v.id("aiProviderKeys"),
    models: v.array(v.object({ id: v.string(), label: v.string() })),
  },
  returns: v.null(),
  handler: async (ctx, { internalKey, keyId, models }) => {
    validateInternalKey(internalKey);
    const key = await ctx.db.get("aiProviderKeys", keyId);
    if (key?.provider === CHATGPT_PROVIDER) await ctx.db.patch("aiProviderKeys", keyId, { models });
    return null;
  },
});

/**
 * Lets one caller refresh the tokens it read as `secretRef`. "changed" when they were replaced
 * since, "busy" while another caller holds the lease.
 */
export const claimChatGptRefresh = mutation({
  args: {
    internalKey: v.string(),
    keyId: v.id("aiProviderKeys"),
    secretRef: v.string(),
    leaseId: v.string(),
    leaseMs: v.number(),
  },
  returns: v.union(v.literal("acquired"), v.literal("busy"), v.literal("changed")),
  handler: async (ctx, { internalKey, keyId, secretRef, leaseId, leaseMs }) => {
    validateInternalKey(internalKey);
    const key = await ctx.db.get("aiProviderKeys", keyId);
    if (!key?.chatgpt || key.secretRef !== secretRef) return "changed";
    const now = Date.now();
    if (key.chatgpt.refreshLease && key.chatgpt.refreshLease.expiresAt > now) return "busy";
    await ctx.db.patch("aiProviderKeys", keyId, {
      chatgpt: { ...key.chatgpt, refreshLease: { id: leaseId, expiresAt: now + leaseMs } },
    });
    return "acquired";
  },
});

/**
 * Ends a refresh: with new tokens, with nothing (OpenAI could not be asked), or because the
 * sign-in is over. False when the caller's lease is gone, and then nothing changes.
 */
export const endChatGptRefresh = mutation({
  args: {
    internalKey: v.string(),
    keyId: v.id("aiProviderKeys"),
    leaseId: v.string(),
    outcome: v.union(
      v.object({ kind: v.literal("refreshed"), accessExpiresAt: v.number(), ...sealedTokens }),
      v.object({ kind: v.literal("failed") }),
      v.object({ kind: v.literal("signed_out") }),
    ),
  },
  returns: v.boolean(),
  handler: async (ctx, { internalKey, keyId, leaseId, outcome }) => {
    validateInternalKey(internalKey);
    const key = await ctx.db.get("aiProviderKeys", keyId);
    if (!key?.chatgpt || key.chatgpt.refreshLease?.id !== leaseId) return false;
    const chatgpt = { ...key.chatgpt, refreshLease: undefined };
    if (outcome.kind === "refreshed") {
      const { accessExpiresAt, secretRef, kekProvider, kekKeyId, wrappedDek, ciphertext, iv, authTag } = outcome;
      await ctx.db.patch("aiProviderKeys", keyId, {
        secretRef, kekProvider, kekKeyId, wrappedDek, ciphertext, iv, authTag,
        chatgpt: { ...chatgpt, accessExpiresAt },
      });
    } else {
      await ctx.db.patch("aiProviderKeys", keyId, {
        chatgpt,
        ...(outcome.kind === "signed_out" && { status: "invalid" as const, statusMessage: "The sign-in has ended." }),
      });
    }
    return true;
  },
});

/** Deletes the user's ChatGPT row, tokens included. */
export const deleteChatGpt = mutation({
  args: { internalKey: v.string(), userId: v.string() },
  returns: v.null(),
  handler: async (ctx, { internalKey, userId }) => {
    validateInternalKey(internalKey);
    const key = await chatGptRow(ctx, userId);
    if (key) await deleteKey(ctx, key);
    return null;
  },
});

// ─── Pictures ───
//
// The agent makes pictures only on a key whose owner allowed it, so the user's
// provider bills them and Codenaya never pays.

/** Sets how many pictures the agent may make on a key in one run; 0 turns it off. */
export const setImagesPerRun = mutation({
  args: { keyId: v.id("aiProviderKeys"), imagesPerRun: v.number() },
  returns: v.null(),
  handler: async (ctx, { keyId, imagesPerRun }) => {
    const identity = await verifyAuth(ctx);
    const key = await assertKeyOwner(ctx, keyId, identity.subject);

    if (!AI_PROVIDERS[key.provider].imageModel || !IMAGES_PER_RUN_OPTIONS.some((option) => option === imagesPerRun)) {
      throw appError("INVALID_ARGUMENT", "This key can't make that many pictures");
    }
    await ctx.db.patch("aiProviderKeys", keyId, {
      imagesPerRun: imagesPerRun || undefined,
      updatedAt: Date.now(),
    });
    return null;
  },
});

/** The project owner's newest working key that may make pictures. */
const imageKeyFor = async (ctx: QueryCtx, projectId: Id<"projects">) => {
  const project = await ctx.db.get("projects", projectId);
  if (!project) return undefined;
  const keys = await ctx.db
    .query("aiProviderKeys")
    .withIndex("by_user", (q) => q.eq("userId", project.ownerId))
    .order("desc")
    .take(MAX_KEYS_LISTED);
  return keys.find((key) => key.status === "active" && key.imagesPerRun && AI_PROVIDERS[key.provider].imageModel);
};

/** How many pictures a run in this project may make; 0 when the owner allows none. */
export const getImagesPerRun = query({
  args: { internalKey: v.string(), projectId: v.id("projects") },
  returns: v.number(),
  handler: async (ctx, args) => {
    validateInternalKey(args.internalKey);
    return (await imageKeyFor(ctx, args.projectId))?.imagesPerRun ?? 0;
  },
});

type ImageClaim =
  | { refused: null; key: Doc<"aiProviderKeys">; left: number }
  | { refused: "limit"; limit: number }
  | { refused: "off" }
  | { refused: "repeated" };

/**
 * Counts one picture against the run's limit and hands back the sealed key to
 * make it with. Called right before the paid request: a `claimId` works once,
 * so a step that runs again never pays again. Failed pictures count too.
 */
export const claimImage = mutation({
  args: {
    internalKey: v.string(),
    projectId: v.id("projects"),
    messageId: v.id("messages"),
    claimId: v.string(),
  },
  handler: async (ctx, args): Promise<ImageClaim> => {
    validateInternalKey(args.internalKey);
    await assertRunWriting(ctx, args.projectId, args.messageId);

    const claims = (await ctx.db.get("messages", args.messageId))?.imageClaims ?? [];
    if (claims.includes(args.claimId)) return { refused: "repeated" };
    const key = await imageKeyFor(ctx, args.projectId);
    if (!key?.imagesPerRun) return { refused: "off" };
    if (claims.length >= key.imagesPerRun) return { refused: "limit", limit: key.imagesPerRun };

    await ctx.db.patch("messages", args.messageId, { imageClaims: [...claims, args.claimId] });
    return { refused: null, key, left: key.imagesPerRun - claims.length - 1 };
  },
});
