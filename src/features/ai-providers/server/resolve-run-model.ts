import { NextResponse } from "next/server";
import { z } from "zod";

import { convex } from "@/lib/convex-client";
import {
  ACCOUNT_DELETED_MESSAGE,
  INSUFFICIENT_CREDITS_CODE,
  PLATFORM_UNAVAILABLE_MESSAGE,
  type RunSource,
  platformCreditRefusal,
  creditLimitsEnforced,
  minRunCredits,
  MIN_SWARM_CREDITS,
  SWARM_CREDIT_MESSAGE,
} from "@/features/billing/credits";
import { planCatalog } from "@/features/billing/model-access";
import { MODEL_LIMIT_CODE, spendRefusal, spendRefusalMessage } from "@/features/billing/model-spend";
import { billingRolloutEnabled } from "@/features/billing/server/dodo-config";
import { readPlatformPermission } from "@/features/billing/server/platform-permission";
import type { AgentModelChoice } from "@/features/conversations/agent-models";

import {
  PROMO_REFUSAL_MESSAGES,
  type PromoModelKind,
  type PromoRunRefusal,
  promoRunRefusal,
} from "@/features/promotions/github-promo";

import {
  AUTO_MODEL_ID,
  AUTO_NO_VISION_MESSAGE,
  type RunTask,
  autoRouteModel,
  autoRunLabel,
} from "../auto-route";
import { type ModelPricing, pickableModels, promoKindOf } from "../catalog";
import {
  type PlatformProviderId,
  type RoutedCatalog,
  type RoutedModel,
  resolveCatalogModel,
  utilityModel,
} from "../platform";
import {
  CHATGPT_PROVIDER,
  modelAcceptsImages,
  modelIdsFor,
  runModelLabel,
  titleModelFor,
} from "../registry";
import { buildAgentKitModel, withEffort } from "./agentkit-model";
import { assertSafeProviderBaseUrl } from "./base-url";
import { CHATGPT_OFF_MESSAGE, checkChatGpt } from "./chatgpt/access";
import { chatGptConfig } from "./chatgpt/config";
import { chatGptRunModel, planFailureReply, readForRun } from "./chatgpt/plan-model";
import {
  AI_NOT_CONFIGURED_MESSAGE,
  isPlatformConfigured,
  platformAgentModel,
  platformCatalog,
  platformKeyRefused,
} from "./platform-model";
import { ProviderKeyError } from "./provider-key-error";
import { openProviderKey } from "./sealed-key";
import { OUT_OF_CREDIT_PATTERN, isOutOfCredit, testConnection } from "./test-connection";
import { api } from "../../../../convex/_generated/api";
import type { Doc, Id } from "../../../../convex/_generated/dataModel";
import { IMAGES_UNREADABLE_CODE } from "@/features/conversations/chat-images";
import { KEY_FAILURE_SUFFIX, RUN_IMAGES_REFUSED_MESSAGE } from "@/features/conversations/failed-run-reply";

/**
 * Which model and key an agent run uses.
 *
 * Two checkpoints, same rules: `validateModelChoice` in the API route (so a bad
 * choice fails the request before anything is created) and `runStartRefusal` in
 * the Inngest function (the event is the boundary it trusts, and anything
 * holding the event key can send one). The plan's models are checked only there:
 * an admitted run keeps its model when the plan or the catalog's default changes.
 * `resolveRunModel` then builds the model on every replay without asking again,
 * and `requireRunAllowed` is asked before each new inference (`inference-gate.ts`).
 *
 * ## The decrypted key never becomes a step result
 *
 * Inngest persists every `step.run` return value. `resolveRunModel` is called in
 * the function body, outside any step, and hands back AgentKit models whose key
 * lives only in memory — the same rule as MCP `resolve-servers`. Re-resolving on
 * each replay is the price; it is one Convex read and one unwrap.
 *
 * ## No fallback to the platform key
 *
 * A missing, invalid or rejected user key fails the run with a message pointing
 * to the settings page. Silently switching to Codenaya's key would surprise the
 * user with credit spend and a different provider.
 */

export const AI_PROVIDERS_SETTINGS_PATH = "/settings/ai-providers";

/**
 * The `model` field of a send request. Checked by `validateModelChoice` rather
 * than here: an unknown platform id falls back to the default, a BYOK choice
 * must be the caller's key and one of its models. A bare string is a platform
 * model id from a client predating BYOK.
 */
export const modelChoiceSchema = z
  .union([
    z.string(),
    z.object({ keyId: z.string().optional(), modelId: z.string() }),
  ])
  .optional();

export type ModelChoiceInput = z.infer<typeof modelChoiceSchema>;

/** A validated choice, recorded on the assistant message and sent on the event. */
export interface RunModelChoice {
  keyId?: Id<"aiProviderKeys">;
  modelId: string;
  label: string;
  /** Platform runs: the provider whose key serves the model's route. */
  provider?: PlatformProviderId;
}

/**
 * A choice the route refuses: someone else's key (403), a model it lacks
 * (400), or platform AI without a key (503, `code: "ai_not_configured"`).
 */
export class ModelChoiceError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 402 | 403 | 503,
    readonly code?: string,
  ) {
    super(message);
  }
}

/**
 * `userId`'s live entitlement, whether or not credits are enforced. A billing
 * hold or deletion refuses platform and promo runs; on their own key, only
 * deletion does.
 */
async function requirePermission({ internalKey, userId, byok }: { internalKey: string; userId: string; byok: boolean }) {
  const view = await readPlatformPermission({ internalKey, userId });
  if (byok && view.reason === "deleted") {
    throw new ModelChoiceError(ACCOUNT_DELETED_MESSAGE, 403);
  }
  if (!byok && !view.platformAllowed) {
    throw new ModelChoiceError(PLATFORM_UNAVAILABLE_MESSAGE, 402, INSUFFICIENT_CREDITS_CODE);
  }
  return view;
}

/** Refuses a pick the user's plan leaves out; an unknown or hidden id still falls back to the default. */
function requirePlanModel(full: RoutedCatalog, allowed: RoutedCatalog, modelId: string) {
  if (!allowed.models.includes(resolveCatalogModel(full, modelId))) {
    throw new ModelChoiceError(
      "This model isn't available on your plan. Pick another model or use your own key.",
      403,
      "plan_model_unavailable",
    );
  }
}

/** Which cap of `model`'s spend limit (ADR 0012) `userId` has reached, if any. */
async function spendLimitReached({
  internalKey,
  userId,
  model,
}: {
  internalKey: string;
  userId: string;
  model: RoutedModel;
}) {
  const limit = model.spendLimit;
  if (!limit) return null;
  const spent = await convex.query(api.modelSpend.getForServer, { internalKey, userId, modelId: model.id });
  return spendRefusal(limit, spent, Date.now());
}

/** Refuses `model` once its per-user or site-wide spend limit is reached (ADR 0012). */
async function refuseOverSpendLimit(args: Parameters<typeof spendLimitReached>[0]) {
  const refusal = await spendLimitReached(args);
  if (refusal && args.model.spendLimit) {
    throw new ModelChoiceError(
      spendRefusalMessage(refusal, args.model.name, args.model.spendLimit.resets),
      402,
      MODEL_LIMIT_CODE,
    );
  }
}

const toChoice = (input: ModelChoiceInput): AgentModelChoice =>
  typeof input === "object" ? input : { modelId: input ?? "" };

/** The send picked Auto (#322): the route classifies it and passes its `task`. */
export const isAutoChoice = (input: ModelChoiceInput) => {
  const { keyId, modelId } = toChoice(input);
  return !keyId && modelId === AUTO_MODEL_ID;
};

/** The message has images and the model cannot read them. */
const visionRequired = (label: string) =>
  new ModelChoiceError(
    `${label} can't read images. Pick a vision model to send them.`,
    400,
    IMAGES_UNREADABLE_CODE,
  );

/** Platform models are labelled as the platform's, whichever provider serves them. */
const platformRunLabel = (model: RoutedModel) => runModelLabel({ id: model.id, label: model.name });

/**
 * Route-side check. Platform ids the catalog doesn't offer (unknown or hidden)
 * fall back to its default, and a model whose route's provider has no key is
 * refused, never re-routed; a BYOK choice must name a key the caller owns and
 * a model that key's provider offers. With `withImages`, the model must accept
 * images.
 *
 * A promo model (ADR 0009) needs the caller's claim with a run left. The check
 * changes nothing; `promoKind` tells `takePromoRun` which run to take once the
 * send is known to go. Every platform model needs credits left (ADR 0011). Ordinary runs stop at their
 * starting budget; admitted swarms finish within their existing run bounds.
 * A model with a spend limit (ADR 0012), promo or not, needs room under it.
 * Once billing is rolled out, Free runs only the default model (`planCatalog`).
 *
 * Auto (#322) becomes the `task`'s route model (`autoRouteModel`: the admin's
 * pool, else the fixed routes, among routes whose provider key is set; else the
 * catalog default) before any of these checks, so the message and the run
 * record that concrete model. An image send on Auto only ever routes to a
 * vision model, and is refused when there is none. Auto skips models at
 * their spend limit or above the remaining credit balance; with none left it
 * falls to the default, checked as usual,
 * and an image send whose vision models are all at their limit gets the 402.
 */
export async function validateModelChoice({
  internalKey,
  userId,
  model,
  withImages = false,
  task = "build",
  mode,
}: {
  internalKey: string;
  userId: string;
  model: ModelChoiceInput;
  withImages?: boolean;
  /** Auto only: what the send is for (`classifyRun`). */
  task?: RunTask;
  mode?: "plan" | "swarm";
}): Promise<RunModelChoice & { promoKind?: PromoModelKind }> {
  const { keyId, modelId } = toChoice(model);
  if (!keyId) {
    const [fullCatalog, view] = await Promise.all([
      platformCatalog(internalKey),
      requirePermission({ internalKey, userId, byok: false }),
    ]);
    const catalog = planCatalog(fullCatalog, view.plan, billingRolloutEnabled());
    requirePlanModel(fullCatalog, catalog, modelId);
    const availability = creditLimitsEnforced() ? view : null;
    const auto = modelId === AUTO_MODEL_ID;
    const configured = catalog.models.filter((m) => isPlatformConfigured(m.provider));
    // Auto routes around a model at its spend limit instead of refusing the send.
    const reached = auto
      ? await Promise.all(configured.map((m) => spendLimitReached({ internalKey, userId, model: m })))
      : [];
    const creditsLeft = availability?.creditsLeft ?? Infinity;
    const needed = (m: RoutedModel) => mode === "swarm" ? MIN_SWARM_CREDITS : minRunCredits(m.pricing);
    const initialRefusal = availability && platformCreditRefusal(availability, mode === "swarm" ? MIN_SWARM_CREDITS : 1);
    if (initialRefusal) {
      throw new ModelChoiceError(mode === "swarm" ? SWARM_CREDIT_MESSAGE : initialRefusal, 402, INSUFFICIENT_CREDITS_CODE);
    }
    const affordable = (m: RoutedModel) =>
      !creditLimitsEnforced() || needed(m) <= creditsLeft;
    const eligible = configured.filter((m, i) => !reached[i] && affordable(m));
    const cheaperModel = pickableModels(eligible).some((m) => !withImages || m.vision);
    let routed = auto ? autoRouteModel(
      eligible,
      // Images need a vision model whatever the task, plan mode included.
      withImages ? "vision" : task,
      catalog.autoModelIds,
    ) : undefined;
    // Text Auto already falls back outside an unusable pool. Keep that fallback affordable too.
    if (auto && !routed && !withImages && configured.some((m) => !affordable(m))) {
      const pickable = pickableModels(eligible);
      routed = pickable.find((m) => m.id === catalog.defaultModelId) ?? pickable[0];
    }
    if (auto && !routed) {
      const unaffordable = autoRouteModel(
        configured.filter((_, i) => !reached[i]),
        withImages ? "vision" : task,
        catalog.autoModelIds,
      );
      if (unaffordable && !affordable(unaffordable)) {
        const refusal = availability && platformCreditRefusal(availability, needed(unaffordable), cheaperModel);
        if (refusal) throw new ModelChoiceError(refusal, 402, INSUFFICIENT_CREDITS_CODE);
      }
    }
    if (auto && withImages && !routed) {
      // A vision model Auto would pick but for its spend limit gets that limit's refusal.
      const capped = autoRouteModel(configured, "vision", catalog.autoModelIds);
      if (capped) await refuseOverSpendLimit({ internalKey, userId, model: capped });
      throw new ModelChoiceError(AUTO_NO_VISION_MESSAGE, 400, "auto_no_vision_model");
    }
    const model = routed || resolveCatalogModel(catalog, modelId);
    if (!isPlatformConfigured(model.provider)) {
      throw new ModelChoiceError(AI_NOT_CONFIGURED_MESSAGE, 503, "ai_not_configured");
    }
    const label = auto ? autoRunLabel(model) : platformRunLabel(model);
    const choice = { modelId: model.id, label, provider: model.provider };
    if (withImages && !model.vision) {
      throw visionRequired(choice.label);
    }
    const promoKind = promoKindOf(model.access);
    if (promoKind) {
      const claim = await convex.query(api.promoClaims.getForServer, { internalKey, userId });
      const refusal = claim ? promoRunRefusal(claim, { kind: promoKind }, Date.now()) : "not_claimed";
      if (refusal) {
        throw promoRefused(refusal);
      }
    }
    await refuseOverSpendLimit({ internalKey, userId, model });
    if (promoKind) {
      requirePlatformPricing(model);
      return { ...choice, promoKind };
    }
    // Development remains opt-in; production always enforces.
    const refusal =
      availability && platformCreditRefusal(availability, needed(model), cheaperModel);
    if (refusal) {
      throw new ModelChoiceError(refusal, 402, INSUFFICIENT_CREDITS_CODE);
    }
    requirePlatformPricing(model);
    return choice;
  }

  await requirePermission({ internalKey, userId, byok: true });

  // A malformed id fails Convex argument validation: same answer as a foreign one.
  const key = await convex
    .query(api.system.getAiProviderKeyForUser, {
      internalKey,
      keyId: keyId as Id<"aiProviderKeys">,
      userId,
    })
    .catch(() => null);

  if (!key) {
    throw new ModelChoiceError("AI provider key not found", 403, "key_not_found");
  }
  if (!modelIdsFor(key).includes(modelId)) {
    throw new ModelChoiceError("Model is not available for this key", 400);
  }
  if (key.provider === CHATGPT_PROVIDER && !chatGptConfig()) {
    throw new ModelChoiceError(CHATGPT_OFF_MESSAGE, 400);
  }

  const label = runModelLabel(modelId, key);
  if (withImages && !modelAcceptsImages(modelId, key)) {
    throw visionRequired(label);
  }

  return { keyId: key._id, modelId, label };
}

/**
 * `validateModelChoice` for route handlers: a refused choice comes back as the
 * JSON error response to return. `runModel` is what the message records;
 * `promoKind` goes to `takePromoRun`.
 *
 *   const { runModel, promoKind, rejected } = await requireModelChoice({ ... });
 *   if (rejected) return rejected;
 */
export async function requireModelChoice(
  args: Parameters<typeof validateModelChoice>[0],
): Promise<
  | { runModel: RunModelChoice; promoKind?: PromoModelKind; rejected?: undefined }
  | { runModel?: undefined; promoKind?: undefined; rejected: NextResponse }
> {
  try {
    const { promoKind, ...runModel } = await validateModelChoice(args);
    return { runModel, promoKind };
  } catch (error) {
    if (error instanceof ModelChoiceError) {
      return { rejected: modelChoiceErrorResponse(error) };
    }
    throw error;
  }
}

const modelChoiceErrorResponse = (error: ModelChoiceError) =>
  NextResponse.json(
    { error: error.message, ...(error.code ? { code: error.code } : {}) },
    { status: error.status },
  );

const promoRefused = (refusal: PromoRunRefusal | "not_claimed") =>
  new ModelChoiceError(PROMO_REFUSAL_MESSAGES[refusal], 403, `promo_${refusal}`);

/**
 * A promo run a send took. `refund` gives it back when the send fails before
 * its agent run starts; it never throws, so it can't replace the route's own
 * error response (a failed refund is logged and the run stays used).
 */
export interface PromoRun {
  refund: () => Promise<void>;
}

const NO_PROMO_RUN: PromoRun = { refund: async () => {} };

/**
 * Takes the promo run (ADR 0009) a validated choice needs, in one Convex
 * transaction, so two sends racing for the last Opus run can't both pass.
 * Call it after the route's ownership checks and before it creates anything;
 * without a `promoKind` it takes nothing. A refusal comes back as the
 * response to return.
 *
 *   const { promoRun, rejected } = await takePromoRun({ internalKey, userId, promoKind });
 *   if (rejected) return rejected;
 *   try { ...create and dispatch; on a failed dispatch, await promoRun.refund()... }
 *   catch (error) { await promoRun.refund(); throw error; }
 */
export async function takePromoRun({
  internalKey,
  userId,
  promoKind,
}: {
  internalKey: string;
  userId: string;
  promoKind: PromoModelKind | undefined;
}): Promise<
  | { promoRun: PromoRun; rejected?: undefined }
  | { promoRun?: undefined; rejected: NextResponse }
> {
  if (!promoKind) {
    return { promoRun: NO_PROMO_RUN };
  }

  const args = { internalKey, userId, kind: promoKind };
  const refusal = await convex.mutation(api.promoClaims.takeRun, args);
  if (refusal) {
    return { rejected: modelChoiceErrorResponse(promoRefused(refusal)) };
  }
  return {
    promoRun: {
      refund: async () => {
        await convex.mutation(api.promoClaims.refundRun, args).catch((error: unknown) => {
          console.error("[promo] couldn't refund a promo run", error);
        });
      },
    },
  };
}

export { KEY_FAILURE_SUFFIX, ProviderKeyError, RUN_IMAGES_REFUSED_MESSAGE };

export const keyFailureMessage = (reason: string) =>
  `${reason} Update it in [Settings → AI providers](${AI_PROVIDERS_SETTINGS_PATH}) and try again. ` +
  KEY_FAILURE_SUFFIX;

/** The reply when the provider refuses the user's key itself. */
export const keyRejectedReply = (key: Pick<Doc<"aiProviderKeys">, "provider" | "label">) =>
  key.provider === CHATGPT_PROVIDER
    ? planFailureReply("sign_in")
    : keyFailureMessage(`Your ${key.label} key was rejected by the provider.`);

type AgentKitModel = ReturnType<typeof buildAgentKitModel>;

/** Swarm workers' model, the first one a route offers (platform catalog id, then OpenRouter's). */
export const SWARM_WORKER_MODEL_IDS = ["claude-haiku-5-5", "anthropic/claude-haiku-5.5"];

/** Swarm sub-orchestrators' model, picked the same way. */
export const SWARM_SUBORCH_MODEL_IDS = ["claude-sonnet-5-5", "anthropic/claude-sonnet-5.5"];

/**
 * Picks a new swarm task's model: its role's, when the owner's plan has it, else the admitted run's own.
 * Once, when the task is created: the worker runs on the id its task row keeps.
 */
export async function resolveWorkerModel({ role, ...args }: Parameters<typeof resolveRunModel>[0] & {
  role?: "worker" | "sub-orchestrator";
}) {
  const roleModelIds = role === "sub-orchestrator" ? SWARM_SUBORCH_MODEL_IDS : SWARM_WORKER_MODEL_IDS;
  if (args.choice.keyId) return resolveRunModel(args, roleModelIds);
  const { internalKey, projectId } = args;
  const project = await convex.query(api.system.getProjectById, { internalKey, projectId });
  if (!project) throw new ProviderKeyError("Project not found");
  const { plan } = await readPlatformPermission({ internalKey, userId: project.ownerId });
  const { models } = planCatalog(await platformCatalog(internalKey), plan, billingRolloutEnabled());
  return resolveRunModel(args, roleModelIds.filter((id) => models.some((model) => model.id === id)));
}

export interface RunModel {
  /** Set for runs on the user's own key. Holds no key material. */
  key?: Pick<Doc<"aiProviderKeys">, "_id" | "userId" | "provider" | "label">;
  /** Set for runs on the platform's key alone: whose key it is. */
  platformProvider?: PlatformProviderId;
  /** The platform's key alone: whether its provider refuses it, for a retry (`platformKeyRefused`). */
  keyRefused?: () => Promise<boolean>;
  /** The coding agent's model. */
  coding: (temperature?: number) => AgentKitModel;
  /** Its id and "provider · model" label, as metered (a worker's may differ from the choice). */
  codingModel: { id: string; label: string };
  /** The conversation title model, on the same provider. */
  title: (temperature?: number) => AgentKitModel;
  /**
   * Whether this run may send images: the model reads them, as resolved now,
   * and is the model the send picked. A substitute (the default, run when the
   * pick was removed or hidden) was never checked against Auto's pool.
   */
  acceptsImages: boolean;
  /**
   * BYOK only: whether the provider still accepts the key (the free
   * test-connection call) and the account can still pay for inference
   * (`isOutOfCredit`). Inngest retries a failed inference with backoff before
   * the run sees the error, so checking first is what lets a revoked or
   * out-of-credit key fail in seconds. Returns no key material, so it is safe
   * as a step.
   */
  checkKey?: () => Promise<{ rejected: boolean }>;
  /**
   * Who pays (ADR 0011), and the catalog prices the run's usage is charged
   * at. No price (the env catalog, BYOK) records tokens at $0.
   */
  metering: { source: RunSource; coding?: ModelPricing; title?: ModelPricing };
}

/**
 * Whether an admitted run may start another inference, read live: its project
 * and the owner's account still stand (the event's owner is never trusted for
 * that), and a promo run still has its claim. Never the plan or credits: an
 * admitted run finishes on its model, within its own bounds.
 */
export async function requireRunAllowed({ internalKey, projectId, source }: {
  internalKey: string;
  projectId: Id<"projects">;
  source: RunSource;
}) {
  const project = await convex.query(api.system.getProjectById, { internalKey, projectId });
  if (!project || project.deletingAt !== undefined) {
    throw new ProviderKeyError("Project not found");
  }
  const view = await requirePermission({ internalKey, userId: project.ownerId, byok: source === "byok" });
  // The send took the run and checked the end date; the run re-checks only
  // the claim, so a run queued just before the end still goes ahead.
  if (source === "promo" && !(await convex.query(api.promoClaims.hasClaimForProjectOwner, { internalKey, projectId }))) {
    throw new ProviderKeyError(PROMO_REFUSAL_MESSAGES.not_claimed);
  }
  return view;
}

/**
 * Why the run may not start, or null: `requireRunAllowed` plus the plan's
 * models and whether the provider takes the platform's key. Call it once,
 * inside a step, so replays keep the first answer.
 */
export async function runStartRefusal({ internalKey, projectId, choice }: {
  internalKey: string;
  projectId: Id<"projects">;
  choice: AgentModelChoice;
}): Promise<string | null> {
  try {
    if (choice.keyId) {
      await requireRunAllowed({ internalKey, projectId, source: "byok" });
      return null;
    }
    const catalog = await platformCatalog(internalKey);
    const { access, provider } = resolveCatalogModel(catalog, choice.modelId);
    const promo = promoKindOf(access);
    const { plan } = await requireRunAllowed({ internalKey, projectId, source: promo ? "promo" : "platform" });
    requirePlanModel(catalog, planCatalog(catalog, plan, billingRolloutEnabled()), choice.modelId);
    return (await platformKeyRefused(provider)) ? AI_NOT_CONFIGURED_MESSAGE : null;
  } catch (error) {
    if (error instanceof ModelChoiceError || error instanceof ProviderKeyError) return error.message;
    throw error;
  }
}

/**
 * Run-side resolution. Throws `ProviderKeyError` when the platform has no key,
 * or when the user's key is gone, not owned by the project's owner, marked
 * invalid, no longer offers the model, or its custom endpoint no longer passes
 * the SSRF guard. Account and plan are not its job (`runStartRefusal`,
 * `requireRunAllowed`): refusing on a replay would lose finished usage.
 * Call it in the function body, never inside `step.run`.
 * `workerModelIds`: a swarm task's run, on the first of them the route offers
 * (hidden catalog entries included), else on the run's model.
 */
export async function resolveRunModel({
  internalKey,
  projectId,
  choice,
}: {
  internalKey: string;
  projectId: Id<"projects">;
  choice: AgentModelChoice;
}, workerModelIds: readonly string[] = []): Promise<RunModel> {
  if (!choice.keyId) {
    // Re-read, not taken from the event: the admin may have re-routed, hidden
    // or removed the model since the route checked it.
    const catalog = await platformCatalog(internalKey);
    // A direct lookup: resolveCatalogModel drops hidden models, and the worker model may be a hidden utility.
    // A promo entry needs the owner's claim; the run's own model needs none it doesn't already have.
    const workerModel = workerModelIds.map((id) => catalog.models.find((m) => m.id === id))
      .find((m) => m && isPlatformConfigured(m.provider) && !promoKindOf(m.access));
    const model = workerModel ?? resolveCatalogModel(catalog, choice.modelId);
    // The key can go missing between the route's check and the run (a redeploy).
    if (!isPlatformConfigured(model.provider)) {
      throw new ProviderKeyError(AI_NOT_CONFIGURED_MESSAGE);
    }
    // A title is no reason to fail the run: without the utility route's key
    // it is written by the run's own model.
    const utility = utilityModel(catalog);
    requirePlatformPricing(model);
    const title = isPlatformConfigured(utility.provider) && (!creditLimitsEnforced() || utility.pricing) ? utility : model;
    return {
      platformProvider: model.provider,
      keyRefused: () => platformKeyRefused(model.provider, model.providerModelId),
      coding: (temperature) => withEffort(platformAgentModel(model.provider, model.providerModelId, temperature),
        { provider: model.provider, model: model.providerModelId, effort: choice.effort }),
      codingModel: { id: model.id, label: platformRunLabel(model) },
      title: (temperature) => platformAgentModel(title.provider, title.providerModelId, temperature),
      acceptsImages: model.vision && model.id === choice.modelId,
      metering: {
        source: promoKindOf(model.access) ? "promo" : "platform",
        coding: model.pricing,
        title: title.pricing,
      },
    };
  }

  const key = await convex.query(api.system.getAiProviderKeyForRun, {
    internalKey,
    keyId: choice.keyId as Id<"aiProviderKeys">,
    projectId,
  });

  if (!key) {
    throw new ProviderKeyError(
      keyFailureMessage("The AI provider key selected for this chat no longer exists."),
    );
  }
  if (key.status === "invalid") {
    throw new ProviderKeyError(keyRejectedReply(key));
  }
  if (!modelIdsFor(key).includes(choice.modelId)) {
    throw new ProviderKeyError(
      keyFailureMessage(`Your ${key.label} key no longer offers ${choice.modelId}.`),
    );
  }

  if (key.provider === CHATGPT_PROVIDER) {
    if (!chatGptConfig()) throw new ProviderKeyError(keyFailureMessage(CHATGPT_OFF_MESSAGE));
    const read = readForRun({ internalKey, keyId: key._id, projectId });
    // An account's models have no small one we know of, so titles and repairs run on the picked one.
    const build = () => chatGptRunModel({ internalKey, read, model: choice.modelId });
    return {
      key: { _id: key._id, userId: key.userId, provider: key.provider, label: key.label },
      coding: build,
      codingModel: { id: choice.modelId, label: runModelLabel(choice.modelId, key) },
      title: build,
      acceptsImages: modelAcceptsImages(choice.modelId, key),
      metering: { source: "byok" },
      // No clear answer is left for the inference itself, as below.
      checkKey: async () => ({ rejected: !(await checkChatGpt({ internalKey, read }).catch(() => true)) }),
    };
  }

  // The base URL was checked when the key was saved, but its host can since
  // resolve somewhere private (DNS rebinding). AgentKit sends inference through
  // `step.ai.infer` or a plain `fetch`, neither of which takes our guarded fetch,
  // so re-check before every run instead.
  if (key.baseUrl) {
    const verdict = await assertSafeProviderBaseUrl(key.baseUrl);
    if (!verdict.ok) {
      throw new ProviderKeyError(
        keyFailureMessage(
          `The endpoint for your ${key.label} key is no longer allowed. ${verdict.reason.replace(/\.?$/, ".")}`,
        ),
      );
    }
  }

  const codingModelId = workerModelIds.find((id) => modelIdsFor(key).includes(id)) ?? choice.modelId;
  const apiKey = await openProviderKey(key);
  const build = (model: string, temperature?: number) =>
    buildAgentKitModel({
      provider: key.provider,
      apiKey,
      baseUrl: key.baseUrl,
      model,
      temperature,
    });
  const titleModel = titleModelFor(key) ?? choice.modelId;

  return {
    key: { _id: key._id, userId: key.userId, provider: key.provider, label: key.label },
    coding: (temperature) => withEffort(build(codingModelId, temperature), { provider: key.provider, model: codingModelId, effort: choice.effort }),
    codingModel: { id: codingModelId, label: runModelLabel(codingModelId, key) },
    title: (temperature) => build(titleModel, temperature),
    acceptsImages: modelAcceptsImages(choice.modelId, key),
    metering: { source: "byok" },
    // Only a definite refusal counts: an unreachable provider is left for the
    // inference itself to retry.
    checkKey: async () => {
      const credential = { provider: key.provider, apiKey, baseUrl: key.baseUrl };
      const result = await testConnection(credential);
      if (!result.ok) {
        return { rejected: result.kind === "unauthorized" };
      }
      return { rejected: await isOutOfCredit({ ...credential, model: choice.modelId }) };
    },
  };
}

/**
 * Provider wording for a refused key: unauthorized, forbidden, payment
 * required or out of quota. AgentKit rethrows only the error body's message,
 * so the status code is often gone by the time the run sees the error.
 */
const KEY_REJECTION_PATTERNS = [
  /\b(401|402|403)\b/,
  /unauthori[sz]ed|forbidden|payment required/i,
  /invalid[ _-]?(x-)?api[ _-]?key|incorrect api key|no auth credentials/i,
  /authentication[_ ]?error/i,
  OUT_OF_CREDIT_PATTERN,
];

/**
 * Whether a failed inference means the provider refused the key itself.
 * Plain rate limits and server errors are not the key's fault.
 */
export function isProviderKeyRejection(error: unknown): boolean {
  const text = errorText(error);
  return KEY_REJECTION_PATTERNS.some((pattern) => pattern.test(text));
}

/** Message, status and cause chain of an error, flattened for matching. */
function errorText(error: unknown, depth = 0): string {
  if (depth > 4 || error == null) return "";
  if (typeof error !== "object") return String(error);
  const { message, status, cause, error: inner } = error as Record<string, unknown>;
  return [message, status, errorText(cause, depth + 1), errorText(inner, depth + 1)]
    .filter((part) => part !== undefined && part !== "")
    .join(" ");
}

/** Unknown provider cost cannot be treated as free platform inference. */
function requirePlatformPricing(model: RoutedModel) {
  if (creditLimitsEnforced() && !model.pricing) {
    throw new ModelChoiceError("Pricing for this platform model is unavailable. Pick another model or use your own key.", 503, "model_pricing_unavailable");
  }
}
