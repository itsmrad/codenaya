import { z } from "zod";
import { NextResponse } from "next/server";
import { requireUserId } from "@/features/auth/server/require-user-id";
import { parseJsonBody, promptText } from "@/lib/parse-json-body";
import {
  AGENT_MESSAGE_RATE_LIMIT,
  checkRateLimit,
  rateLimitedResponse,
} from "@/lib/rate-limit";

import { modelChoiceSchema } from "@/features/ai-providers/server/resolve-run-model";
import { MAX_CHAT_IMAGES } from "@/features/conversations/chat-images";
import { MAX_GOAL_LENGTH, areGoalLimits } from "@/features/conversations/goal";
import { DELIVERIES } from "@/features/conversations/message-queue";
import {
  MAX_SELECTED_ELEMENTS,
  selectedElementSchema,
} from "@/features/conversations/selected-elements";
import { PLAN_MODE, SWARM_MODE } from "@/features/conversations/plan-mode";
import { sendMessage } from "@/features/conversations/server/send-message";

// Seconds. The browser waits a little longer (SEND_TIMEOUT_MS), so it hears about a send that ran out of time.
export const maxDuration = 60;

const requestSchema = z.object({
  conversationId: z.string(),
  message: promptText,
  model: modelChoiceSchema,
  // Storage ids of images registered through api.chatImages.register.
  images: z.array(z.string()).max(MAX_CHAT_IMAGES).optional(),
  // Preview elements picked in Select mode (#227), length-capped here.
  elements: z.array(selectedElementSchema).max(MAX_SELECTED_ELEMENTS).optional(),
  // Plan mode (#120): the agent replies with a plan and writes nothing. Swarm: it leads parallel workers.
  mode: z.enum([PLAN_MODE, SWARM_MODE]).optional(),
  // A fix request ("Fix with AI" #223, loop-breaker retry #306): Auto routes it to the fix model.
  source: z.literal("fix").optional(),
  // During this chat's run: read by it at its next turn, answered beside it (ADR 0024), or sent after it. Without it, after (ADR 0020).
  delivery: z.enum(DELIVERIES).optional(),
  // Work until a goal is reached: `message` is the goal, and these are the user's limits.
  goal: z.object({ maxRounds: z.number(), maxCredits: z.number() }).refine(areGoalLimits).optional(),
  // An earlier request run again: this one takes its place, and that of everything after it. See convex/rerun.ts.
  replace: z.object({ messageId: z.string(), checkpointId: z.string().nullable(), lastSeenId: z.string() }).optional(),
}).refine(({ goal, message, mode, images, elements, delivery, replace }) =>
  // Build only, and nothing the next rounds wouldn't have.
  !goal || (message.trim() !== "" && message.length <= MAX_GOAL_LENGTH && !mode && !images?.length && !elements?.length && (delivery ?? "after") === "after" && !replace),
  { path: ["goal"] },
).refine(({ delivery, replace }) => delivery !== "aside" || !replace, { path: ["replace"] });

export async function POST(request: Request) {
  const { userId, unauthorized } = await requireUserId();

  if (unauthorized) {
    return unauthorized;
  }

  const rateLimit = checkRateLimit(userId, AGENT_MESSAGE_RATE_LIMIT);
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

  return sendMessage({ internalKey, userId, ...data });
};
