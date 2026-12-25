import { z } from "zod";
import { NextResponse } from "next/server";
import { requireUserId } from "@/features/auth/server/require-user-id";
import { parseJsonBody, promptText } from "@/lib/parse-json-body";
import {
  CREATE_WITH_PROMPT_RATE_LIMIT,
  checkRateLimit,
  rateLimitedResponse,
} from "@/lib/rate-limit";

import { MAX_CHAT_IMAGES } from "@/features/conversations/chat-images";
import { DEFAULT_CONVERSATION_TITLE } from "@/features/conversations/constants";
import { type DesignKitName, isDesignKit } from "@/features/conversations/design-kits";
import { STYLE_WORLDS } from "@/features/conversations/design-kits/style";
import { PLAN_MODE, SWARM_MODE } from "@/features/conversations/plan-mode";
import { swarmOffResponse } from "@/features/conversations/server/swarm-off";
import {
  modelChoiceSchema,
  requireModelChoice,
  takePromoRun,
} from "@/features/ai-providers/server/resolve-run-model";

import { convex } from "@/lib/convex-client";
import { generateProjectName } from "@/lib/project-names";
import {
  DISPATCH_FAILED_ERROR,
  dispatchProcessMessageOrFail,
} from "@/lib/message-processor";
import { detectCredential, FIRST_PROMPT_KEY_REFUSAL } from "@/features/integrations/credential-guard";
import { getTemplateSeedFiles } from "@/features/templates/seed-files";
import { expoEnabled } from "@/features/conversations/inngest/expo-starter";
import { promptFramework, STARTERS } from "@/features/conversations/inngest/starter-only";
import { readTemplateSource } from "@/features/templates/server/template-source";
import {
  EXPO_TEMPLATE,
  STARTER_TEMPLATE_IDS,
  getStarterTemplate,
} from "@/features/templates/templates";

import { api } from "../../../../../convex/_generated/api";
import type { Id } from "../../../../../convex/_generated/dataModel";

const requestSchema = z.object({
  prompt: promptText.min(1),
  framework: z.enum(["vite", "next", "tanstack-start"]).optional(),
  model: modelChoiceSchema,
  /** Storage ids of pictures uploaded through api.chatImages.generateStartUploadUrl. */
  images: z.array(z.string()).max(MAX_CHAT_IMAGES).optional(),
  /** Seeds the project with a starter template's files first (#119); an instant one gets no run (#362). */
  templateId: z.enum([...STARTER_TEMPLATE_IDS, EXPO_TEMPLATE.id]).refine((id) => id !== EXPO_TEMPLATE.id || expoEnabled()).optional(),
  /** A prompt typed on the landing page before sign-up, for activation events (#339). */
  fromLanding: z.boolean().optional(),
  /** Ask / Plan or Swarm mode, as in the messages route; omitted means build. */
  mode: z.enum([PLAN_MODE, SWARM_MODE]).optional(),
  /** The look picked in the style gallery. A name we don't know counts as none: the run then picks. */
  designKit: z.custom<DesignKitName>(isDesignKit).optional().catch(undefined),
  /** The style card picked in the setup questions. Like the kit, an unknown one counts as none. */
  styleWorld: z.object({
    name: z.string().refine((name) => STYLE_WORLDS.some((world) => world.name === name)),
    seed: z.string().max(16),
  }).optional().catch(undefined),
});

export async function POST(request: Request) {
  const { userId, unauthorized } = await requireUserId();

  if (unauthorized) {
    return unauthorized;
  }

  const rateLimit = checkRateLimit(userId, CREATE_WITH_PROMPT_RATE_LIMIT);
  if (!rateLimit.allowed) {
    return rateLimitedResponse(rateLimit);
  }

  const internalKey = process.env.CODENAYA_CONVEX_INTERNAL_KEY;

  if (!internalKey) {
    return NextResponse.json(
      { error: "Internal key not configured" },
      { status: 500 }
    );
  }

  const { data, invalid } = await parseJsonBody(request, requestSchema);

  if (invalid) {
    return invalid;
  }

  const { prompt, framework, model, images, templateId, fromLanding, mode, designKit, styleWorld } = data;
  const template = templateId ? getStarterTemplate(templateId) : undefined;
  const starterFramework = template?.id === EXPO_TEMPLATE.id ? "expo" : framework ?? promptFramework(prompt);

  if (detectCredential(prompt).detected) {
    return NextResponse.json(
      {
        error: FIRST_PROMPT_KEY_REFUSAL,
        code: "credential_detected",
      },
      { status: 422 },
    );
  }

  // An instant template is a finished app (#362): seed its source, no run,
  // so no model choice either. Its source is read before anything is created.
  if (template?.instant) {
    const source = await readTemplateSource(template.id);
    try {
      const { projectId } = await convex.mutation(api.projectCreate.createSeededProject, {
        internalKey,
        projectName: template.id,
        conversationTitle: DEFAULT_CONVERSATION_TITLE,
        ownerId: userId,
        source: "template",
        files: getTemplateSeedFiles(template, source),
      });
      return NextResponse.json({ projectId });
    } catch (error) {
      console.error("[create-with-prompt] couldn't create the template project", error);
      return NextResponse.json(
        { error: "The template couldn't be created. Try again.", code: "seed_failed" },
        { status: 502 },
      );
    }
  }

  const swarmOff = await swarmOffResponse(mode);
  if (swarmOff) {
    return swarmOff;
  }

  // Auto (#322): a first run is a build unless it is Ask / Plan, as `classifyRun` routes it.
  const { runModel, promoKind, rejected } = await requireModelChoice({
    internalKey,
    userId,
    model,
    task: mode === PLAN_MODE ? "plan" : undefined,
    withImages: Boolean(images?.length),
    mode,
  });

  if (rejected) {
    return rejected;
  }

  // Before anything is created (ADR 0009).
  const { promoRun, rejected: promoRejected } = await takePromoRun({
    internalKey,
    userId,
    promoKind,
  });

  if (promoRejected) {
    return promoRejected;
  }

  // A send that fails before its agent run starts gives its promo run back.
  try {
    // Name it after its template, or generate a random name
    const projectName = template?.id ?? generateProjectName();

    // The project, its files and both messages land together, or nothing does.
    const { projectId, conversationId, assistantMessageId } = await convex.mutation(
      api.projectCreate.createSeededProject,
      {
        internalKey,
        projectName,
        conversationTitle: DEFAULT_CONVERSATION_TITLE,
        ownerId: userId,
        source: template ? "template" : fromLanding ? "landing" : "dashboard",
        // A random name gives way to the first conversation title (#288).
        ...(template ? {} : { nameSource: "generated" as const }),
        ...(designKit ? { designKit } : {}),
        ...(styleWorld ? { styleWorld } : {}),
        // Prompt-flow templates use Vite files; an explicit Next or Start selection takes precedence.
        files:
          template && starterFramework === "vite"
            ? getTemplateSeedFiles(template)
            : [...STARTERS[starterFramework]],
        message: {
          content: prompt,
          ...(images?.length ? { images: images as Id<"_storage">[] } : {}),
          runModel,
          mode,
        },
      },
    );

    // Trigger configured backend to process the message
    const dispatch = await dispatchProcessMessageOrFail({
      internalKey,
      messageId: assistantMessageId!,
      conversationId,
      projectId,
      ownerId: userId,
      message: prompt,
      model: runModel,
      mode,
    });

    // The project exists either way: return its id so the client can open it
    // and the user can retry from the chat.
    if (!dispatch) {
      // A retry from the chat takes its own run.
      await promoRun.refund();
      return NextResponse.json(
        { error: DISPATCH_FAILED_ERROR, code: "dispatch_failed", projectId },
        { status: 502 },
      );
    }

    return NextResponse.json({ projectId });
  } catch (error) {
    await promoRun.refund();
    throw error;
  }
};
