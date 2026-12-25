import { z } from "zod";
import { generateObject } from "ai";
import { NextResponse } from "next/server";

import { requireUserId } from "@/features/auth/server/require-user-id";
import { withEditorModel } from "@/features/ai-providers/server/editor-model";
import { MAX_DRAFT_ROWS, cleanBlueprint } from "@/features/conversations/blueprint";
import { FIRST_PROMPT_KEY_REFUSAL, detectCredential } from "@/features/integrations/credential-guard";
import { parseJsonBody, promptText } from "@/lib/parse-json-body";
import { BLUEPRINT_RATE_LIMIT, checkRateLimit, rateLimitedResponse } from "@/lib/rate-limit";

/**
 * POST /api/blueprint
 *
 * Drafts the pages and data of a new app from its first prompt (#351), for the
 * owner to edit before the first build. Changes nothing. Runs on the user's
 * default key when they set one, like the other editor AI routes.
 */

const requestSchema = z.object({ prompt: promptText.trim().min(1) });

/** A longer prompt is cut for the draft only; the build gets all of it. */
const MAX_READ_LENGTH = 8_000;

// No limits in the schema: too long an answer is cut by `cleanBlueprint`, not refused.
const draftSchema = z.object({
  pages: z
    .array(z.object({
      name: z.string().describe("The page's name as in the app's menu, one to three words"),
      about: z.string().describe("What people see and do there, in one short sentence"),
    }))
    .describe(`The pages of a modest first version, the first one people see first. At most ${MAX_DRAFT_ROWS.pages}`),
  data: z
    .array(z.object({
      name: z.string().describe("One thing the app keeps, such as Customer or Order"),
      about: z.string().describe("Its fields in plain words, separated by commas"),
    }))
    .describe(`What the app keeps. At most ${MAX_DRAFT_ROWS.data}, empty if it keeps nothing`),
});

const DRAFT_PROMPT = `You plan the first version of a web app, for its owner to check before it is built.

<idea>
{prompt}
</idea>

<instructions>
Include every page and every kind of data the idea names. Add only what the app can't work without.
A small app has few pages; a single page is fine.
Plain words the owner of a small business understands: no code, no markdown, no product or library names.
Write in the language of the idea.
</instructions>`;

const DRAFT_FAILED = "Couldn't draft a plan. Try again, or fill it in yourself.";

export async function POST(request: Request) {
  const { userId, unauthorized } = await requireUserId();
  if (unauthorized) return unauthorized;

  const rateLimit = checkRateLimit(userId, BLUEPRINT_RATE_LIMIT);
  if (!rateLimit.allowed) return rateLimitedResponse(rateLimit);

  const { data, invalid } = await parseJsonBody(request, requestSchema);
  if (invalid) return invalid;
  const { prompt } = data;

  // Never forward a pasted secret to the model.
  if (detectCredential(prompt).detected) {
    return NextResponse.json({ error: FIRST_PROMPT_KEY_REFUSAL, code: "credential_detected" }, { status: 422 });
  }

  try {
    return await withEditorModel({ userId, thinking: false }, async (model) => {
      const { object } = await generateObject({
        model,
        output: "object",
        schema: draftSchema,
        prompt: DRAFT_PROMPT.replace("{prompt}", () => prompt.slice(0, MAX_READ_LENGTH)),
        abortSignal: AbortSignal.any([request.signal, AbortSignal.timeout(20_000)]),
      });
      const blueprint = cleanBlueprint(object);
      return blueprint
        ? NextResponse.json(blueprint)
        : NextResponse.json({ error: DRAFT_FAILED }, { status: 502 });
    });
  } catch (error) {
    if (!request.signal.aborted) console.error("[blueprint] couldn't draft a plan", error);
    return NextResponse.json({ error: DRAFT_FAILED }, { status: 502 });
  }
}
