import { z } from "zod";
import { generateObject } from "ai";
import { NextResponse } from "next/server";
import { requireUserId } from "@/features/auth/server/require-user-id";

import { detectCredential } from "@/features/integrations/credential-guard";
import {
  ENHANCE_PROMPT_RATE_LIMIT,
  checkRateLimit,
  rateLimitedResponse,
} from "@/lib/rate-limit";
import { withEditorModel } from "@/features/ai-providers/server/editor-model";
import { STYLE_GUIDE } from "@/features/conversations/design-style";

/**
 * POST /api/enhance-prompt
 *
 * Rewrites a short build idea ("todo app") into a clearer, more specific spec
 * the user can edit before sending. Returns `{ prompt }` as plain text. Runs on
 * the user's default key when they set one, like the other editor AI routes.
 */

const requestSchema = z.object({
  prompt: z.string().trim().min(1, "prompt is required").max(4_000, "This prompt is too long to enhance. Keep it under 4,000 characters, or send it as it is."),
});

const specSchema = z.object({
  summary: z
    .string()
    .describe("One or two sentences: what the app is and who it is for"),
  pages: z.array(z.string()).describe("Pages or screens, each with its purpose"),
  features: z.array(z.string()).describe("Concrete, buildable features"),
  style: z.object({
    userWords: z
      .array(z.string())
      .describe("Every phrase in the idea about look, style, colours, references or things the user does NOT want, copied exactly. Empty if there is none"),
    direction: z.string().describe("One named look, and in a few words why it fits this product and its users"),
    lightColors: z.string().describe("Light mode: background, text and one accent, each a colour name with its hex value"),
    darkColors: z.string().describe("Dark mode: the same three, as hex values"),
    type: z.string().describe("Typeface pair from Google Fonts by name, and what each is used for"),
    shape: z.string().describe("Corner radius, borders or shadows, and density"),
    icons: z.string().describe("Icon style"),
    signature: z
      .string()
      .describe("One concrete visual idea that belongs to this product only and does a job on the main screen"),
  }),
  data: z.string().describe("Data the app stores or shows, and where it comes from"),
});

const ENHANCE_PROMPT = `You turn a short web app idea into a clear, specific build request for an AI coding agent.

<idea>
{prompt}
</idea>

<instructions>
Keep the user's intent; do not change what they asked for, only make it concrete.
Fill gaps with sensible, modest defaults for a first version. Avoid scope creep.
Write pages and features as short plain-language items. No code, no markdown.
If the idea is already detailed, tighten it rather than inventing more.
Keep file mentions such as @src/App.tsx or @"my notes.txt" exactly as written.
Each style field is one short, concrete line. Names and values, no mood words such as clean, modern or sleek.
The colours you write yourself are never purple, violet, indigo or a gradient, unless the idea asks for it.
</instructions>

<style_guide>
${STYLE_GUIDE}
</style_guide>`;

const flat = (text: string) => text.toLowerCase().replace(/\s+/g, " ").trim();

/** The user's words come first and stay as written; a phrase the model made up is dropped. */
const formatStyle = (style: z.infer<typeof specSchema>["style"], idea: string) => {
  const words = style.userWords.filter((phrase) => flat(phrase) && flat(idea).includes(flat(phrase)));
  return [
    "Style:",
    ...(words.length ? [`- In your words: ${words.map((phrase) => `"${phrase.trim()}"`).join("; ")}`] : []),
    `- Direction: ${style.direction}`,
    `- Light: ${style.lightColors}`,
    `- Dark: ${style.darkColors}`,
    `- Type: ${style.type}`,
    `- Shape: ${style.shape}`,
    `- Icons: ${style.icons}`,
    `- Signature: ${style.signature}`,
  ].join("\n");
};

const formatSpec = (spec: z.infer<typeof specSchema>, idea: string) =>
  [
    spec.summary,
    `Pages:\n${spec.pages.map((page) => `- ${page}`).join("\n")}`,
    `Features:\n${spec.features.map((feature) => `- ${feature}`).join("\n")}`,
    formatStyle(spec.style, idea),
    `Data: ${spec.data}`,
  ].join("\n\n");

export async function POST(request: Request) {
  const { userId, unauthorized } = await requireUserId();

  if (unauthorized) {
    return unauthorized;
  }

  const rateLimit = checkRateLimit(userId, ENHANCE_PROMPT_RATE_LIMIT);
  if (!rateLimit.allowed) {
    return rateLimitedResponse(rateLimit);
  }

  const parsed = requestSchema.safeParse(await request.json().catch(() => null));

  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid request" },
      { status: 400 },
    );
  }

  const { prompt } = parsed.data;

  // Never forward a pasted secret to the model.
  if (detectCredential(prompt).detected) {
    return NextResponse.json(
      {
        error: "Credentials cannot be sent in a prompt. Remove them and try again.",
        code: "credential_detected",
      },
      { status: 422 },
    );
  }

  try {
    return await withEditorModel({ userId }, async (model) => {
      const { object } = await generateObject({
        model,
        output: "object",
        schema: specSchema,
        prompt: ENHANCE_PROMPT.replace("{prompt}", () => prompt),
        abortSignal: AbortSignal.timeout(30_000),
      });

      return NextResponse.json({ prompt: formatSpec(object, prompt) });
    });
  } catch (error) {
    console.error("Enhance prompt error:", error);
    return NextResponse.json(
      { error: "Failed to enhance prompt" },
      { status: 500 },
    );
  }
}
