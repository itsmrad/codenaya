import { z } from "zod";
import { generateObject } from "ai";
import { NextResponse } from "next/server";
import { requireUserId } from "@/features/auth/server/require-user-id";
import { MAX_FILE_NAME_LENGTH, codeText, parseJsonBody, promptText } from "@/lib/parse-json-body";

import { getFirecrawl } from "@/lib/firecrawl";
import { MAX_SCRAPED_CHARS, MAX_SCRAPE_URLS } from "@/lib/scrape-limits";
import { QUICK_EDIT_TIMEOUT_MS } from "@/lib/request-timeouts";
import { withEditorModel } from "@/features/ai-providers/server/editor-model";
import { isSecretPath } from "../../../../convex/secretFiles";
import {
  QUICK_EDIT_RATE_LIMIT,
  checkRateLimit,
  rateLimitedResponse,
} from "@/lib/rate-limit";

const quickEditSchema = z.object({
  editedCode: z
    .string()
    .describe(
      "The edited version of the selected code based on the instruction"
    ),
});

const quickEditRequestSchema = z.object({
  fileName: z.string().trim().min(1, "fileName is required").max(MAX_FILE_NAME_LENGTH),
  selectedCode: codeText.min(1, "selectedCode is required"),
  fullCode: codeText.optional(),
  instruction: promptText.min(1, "instruction is required"),
});

const URL_REGEX = /https?:\/\/[^\s)>\]]+/g;

const QUICK_EDIT_PROMPT = `You are a code editing assistant. Edit the selected code based on the user's instruction.

<context>
<selected_code>
{selectedCode}
</selected_code>
<full_code_context>
{fullCode}
</full_code_context>
</context>

{documentation}

<instruction>
{instruction}
</instruction>

<instructions>
Return ONLY the edited version of the selected code.
Maintain the same indentation level as the original.
Do not include any explanations or comments unless requested.
If the instruction is unclear or cannot be applied, return the original code unchanged.
</instructions>`;

export async function POST(request: Request) {
  // One limit for the page scrapes and the model together, under the browser's
  // own, and no model call once the client has left.
  const signal = AbortSignal.any([request.signal, AbortSignal.timeout(QUICK_EDIT_TIMEOUT_MS - 2_000)]);

  try {
    const { userId, unauthorized } = await requireUserId();

    if (unauthorized) {
      return unauthorized;
    }

    const rateLimit = checkRateLimit(userId, QUICK_EDIT_RATE_LIMIT);
    if (!rateLimit.allowed) {
      return rateLimitedResponse(rateLimit);
    }

    const { data, invalid } = await parseJsonBody(request, quickEditRequestSchema);

    if (invalid) {
      return invalid;
    }

    const { fileName, selectedCode, fullCode, instruction } = data;

    // The same files autocomplete skips. The user asked for this edit, so say why.
    if (isSecretPath(fileName)) {
      return NextResponse.json(
        { error: "AI editing is off for files that hold secrets.", code: "secret_file" },
        { status: 403 },
      );
    }

    return await withEditorModel({ userId }, async (model) => {
      const urls = (instruction.match(URL_REGEX) || []).slice(0, MAX_SCRAPE_URLS);
      let documentationContext = "";
      // Firecrawl is optional: without a key, edit without documentation context.
      const firecrawl = getFirecrawl();

      if (firecrawl && urls.length > 0) {
        const scrapedResults = await Promise.all(
          urls.map(async (url) => {
            try {
              const result = await firecrawl.scrape(url, {
                formats: ["markdown"],
                timeout: 10_000,
              });

              if (result.markdown) {
                return `<doc url="${url}">\n${result.markdown.slice(0, MAX_SCRAPED_CHARS)}\n</doc>`;
              }

              return null;
            } catch {
              return null;
            }
          })
        );

        const validResults = scrapedResults.filter(Boolean);

        if (validResults.length > 0) {
          documentationContext = `<documentation>\n${validResults.join("\n\n")}\n</documentation>`;
        }
      }

      const prompt = QUICK_EDIT_PROMPT
        .replace("{selectedCode}", selectedCode)
        .replace("{fullCode}", fullCode || "")
        .replace("{instruction}", instruction)
        .replace("{documentation}", documentationContext);

      signal.throwIfAborted();
      const { object } = await generateObject({
        model,
        output: "object",
        schema: quickEditSchema,
        prompt,
        abortSignal: signal,
      });

      return NextResponse.json({ editedCode: object.editedCode });
    });
  } catch (error) {
    console.error("Edit error:", error);
    return NextResponse.json(
      { error: "Failed to generate edit" },
      { status: 500 }
    );
  }
};
