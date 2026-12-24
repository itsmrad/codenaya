import { createTool } from "@inngest/agent-kit";
import { nanoid } from "nanoid";
import { z } from "zod";

import { AI_PROVIDERS, baseUrlFor } from "@/features/ai-providers/registry";
import { openProviderKey } from "@/features/ai-providers/server/sealed-key";
import { readBoundedBody } from "@/features/billing/server/bounded-body";
import { MAX_UPLOAD_FILE_BYTES } from "@/features/projects/upload-limits";
import { convex } from "@/lib/convex-client";
import { errorLabel, getAppError } from "@/lib/convex-error";
import { uploadBlob } from "@/lib/upload-blob";

import { api } from "../../../../../convex/_generated/api";
import type { Doc, Id } from "../../../../../convex/_generated/dataModel";
import {
  folderEnsurer,
  folderPaths,
  getProjectFiles,
  indexProjectFiles,
  invalidPathError,
  isSecretPath,
  lockedPathError,
  normalizePath,
  secretPathError,
  splitPath,
} from "./paths";

/**
 * Agent tool: make a picture with the user's own provider key and save it in
 * the project. The provider bills the user for it, never Codenaya, so the tool
 * exists only in runs whose owner allowed pictures on a key (`imagesPerRun`).
 *
 * The key is opened inside the step and never returned, logged or put in an
 * error, and neither is the provider's own error text, which could quote it.
 */

interface CreateImageToolOptions {
  projectId: Id<"projects">;
  internalKey: string;
  messageId: Id<"messages">;
  /** What the user allows per run, for the description. `claimImage` enforces it. */
  limit: number;
}

/** OpenAI takes pixels, OpenRouter a ratio; each pair is the same shape. */
const SHAPES = {
  square: { size: "1024x1024", aspect_ratio: "1:1" },
  landscape: { size: "1536x1024", aspect_ratio: "3:2" },
  portrait: { size: "1024x1536", aspect_ratio: "2:3" },
} as const;
type Shape = keyof typeof SHAPES;
const SHAPE_NAMES = ["square", "landscape", "portrait"] as const satisfies readonly Shape[];

const FORMATS: Record<string, "png" | "jpeg" | "webp"> = { png: "png", jpg: "jpeg", jpeg: "jpeg", webp: "webp" };

/** With two tries of `uploadBlob`, inside the 300 s function limit. */
const PICTURE_TIMEOUT_MS = 150_000;
/** The picture as base64 (4/3 of its size) and the JSON around it. */
const MAX_RESPONSE_BYTES = Math.ceil((MAX_UPLOAD_FILE_BYTES * 4) / 3) + 64 * 1024;

const paramsSchema = z.object({
  path: z.string({ error: 'Provide a "path" string, like "public/images/hero.png"' }),
  prompt: z.string({ error: 'Provide a "prompt" string that describes the picture' }).trim()
    .min(1, "Describe the picture in prompt").max(4000, "Keep prompt under 4000 characters"),
  shape: z.enum(SHAPE_NAMES, { error: "shape must be square, landscape or portrait" }),
});

/** Whether the bytes start like a PNG, JPEG or WebP file. */
const isPicture = (bytes: Buffer) =>
  bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) ||
  bytes.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff])) ||
  (bytes.toString("latin1", 0, 4) === "RIFF" && bytes.toString("latin1", 8, 12) === "WEBP");

const refusalText = (status: number, provider: string) => {
  if (status === 401 || status === 403) {
    return `Error: ${provider} did not allow this key to make pictures. Don't try again in this run. Tell the user to check the key under Settings, AI providers, and whether their ${provider} account may use image models.`;
  }
  if (status === 402 || status === 429) {
    return `Error: the user's ${provider} account is out of money or at its limit. Don't try again in this run, and tell the user.`;
  }
  if (status === 400 || status === 422) {
    return `Error: ${provider} refused this picture. Describe it differently, without real people or brands.`;
  }
  return `Error: ${provider} could not make the picture (status ${status}).`;
};

/** The one paid request. It is never sent twice for one claim. */
const requestPicture = async (
  key: Doc<"aiProviderKeys">,
  { prompt, shape, format }: { prompt: string; shape: Shape; format: string },
): Promise<{ bytes: Buffer<ArrayBuffer> } | { error: string }> => {
  const { label, imageModel } = AI_PROVIDERS[key.provider];
  const { size, aspect_ratio } = SHAPES[shape];
  const response = await fetch(`${baseUrlFor(key)}/images/generations`, {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.timeout(PICTURE_TIMEOUT_MS),
    headers: { Authorization: `Bearer ${await openProviderKey(key)}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model: imageModel,
      prompt,
      n: 1,
      quality: "medium",
      output_format: format,
      ...(key.provider === "openrouter" ? { aspect_ratio } : { size }),
    }),
  });
  if (!response.ok) {
    await response.body?.cancel().catch(() => {}); // Best effort: its text is never used.
    return { error: refusalText(response.status, label) };
  }
  const body = await readBoundedBody(response, MAX_RESPONSE_BYTES);
  if (!body) return { error: `Error: the picture from ${label} is too large to save.` };
  const encoded: unknown = JSON.parse(new TextDecoder().decode(body))?.data?.[0]?.b64_json;
  const bytes = Buffer.from(typeof encoded === "string" ? encoded : "", "base64");
  if (!isPicture(bytes)) return { error: `Error: ${label} did not send back a PNG, JPEG or WebP picture.` };
  if (bytes.byteLength > MAX_UPLOAD_FILE_BYTES) return { error: `Error: the picture from ${label} is too large to save.` };
  return { bytes };
};

export const createCreateImageTool = ({ projectId, internalKey, messageId, limit }: CreateImageToolOptions) =>
  createTool({
    name: "createImage",
    description:
      "Make a new picture (a photo, illustration or logo) and save it as a file in the project, then use that file in the code. " +
      "Use it when the user asks for a picture, or for one the app clearly needs of its own instead of a stock or placeholder photo. " +
      "Use code or an icon for icons, shapes and plain backgrounds. " +
      `The user's own provider account pays for each picture: at most ${limit} in this run, and a failed one counts too. ` +
      "It never replaces a file, so pick a new name.",
    parameters: z.object({
      path: z.string().describe('Project-relative path ending in .png, .jpg or .webp, like "public/images/hero.png"'),
      prompt: z.string().describe("What the picture shows: subject, style, colors, light and background"),
      shape: z.enum(SHAPE_NAMES).describe("square, landscape (3:2) or portrait (2:3)"),
    }),
    handler: async (params, { step }) => {
      const parsed = paramsSchema.safeParse(params);
      if (!parsed.success) return `Error: ${parsed.error.issues[0].message}`;
      const { path: raw, prompt, shape } = parsed.data;
      const path = normalizePath(raw);
      if (path === undefined) return invalidPathError(raw);
      if (isSecretPath(path)) return secretPathError(path);
      const { dir, name } = splitPath(path);
      const format = FORMATS[/[^.]\.(\w+)$/.exec(name)?.[1].toLowerCase() ?? ""];
      if (!format) return `Error: "${path}" must end in .png, .jpg or .webp.`;
      if (!step) return "Error: pictures can only be made during a run.";

      try {
        // Before anything is paid: a wrong path costs nothing, and the folder is ready for the file.
        const place = await step.run("prepare-image", async (): Promise<{ error: string } | { claimId: string; parentId?: Id<"files"> }> => {
          const index = indexProjectFiles(await getProjectFiles(internalKey, projectId));
          const locked = lockedPathError(index, path);
          if (locked) return { error: `Error: ${locked}` };
          if (index.byPath.has(path)) return { error: `Error: "${path}" already exists. Pick another name.` };
          const parents = dir ? dir.split("/").map((_, i, parts) => parts.slice(0, i + 1).join("/")) : [];
          const blocker = parents.find((parent) => index.byPath.get(parent)?.file && !index.byPath.get(parent)?.folder);
          if (blocker) return { error: `Error: "${blocker}" is a file, not a folder.` };
          const parentId = await folderEnsurer(internalKey, projectId, folderPaths(index), messageId)(dir);
          return { claimId: nanoid(), ...(parentId ? { parentId } : {}) };
        });
        if ("error" in place) return place.error;
        const { claimId, parentId } = place;

        return await step.run("create-image", async () => {
          // May throw, and then runs again. After it, nothing may: the claim is spent.
          const claim = await convex.mutation(api.aiProviders.claimImage, { internalKey, projectId, messageId, claimId });
          if (claim.refused === "limit") {
            return `Error: the user allows ${claim.limit} pictures per run, and this run has used them. Don't try again in this run.`;
          }
          if (claim.refused === "off") return "Error: the user turned pictures off. Don't try again in this run.";
          if (claim.refused === "repeated") {
            return "Error: this picture was interrupted, and it may have been paid for already. Only try again if the app needs it.";
          }

          let storageId: Id<"_storage"> | undefined;
          try {
            const picture = await requestPicture(claim.key, { prompt, shape, format });
            if ("error" in picture) return picture.error;
            const upload = () => uploadBlob(internalKey, picture.bytes);
            storageId = await upload().catch(upload);
            await convex.mutation(api.system.createBinaryFile, {
              internalKey, projectId, messageId, name, storageId, ...(parentId ? { parentId } : {}),
            });
            return `Created ${path} (${shape}). ${claim.left} more picture(s) allowed in this run.`;
          } catch (error) {
            // The name only: a message could hold the key or the prompt.
            console.error("[create-image] failed", errorLabel(error));
            if (storageId) {
              // Best effort: an unclaimed blob is only wasted space.
              await convex.mutation(api.system.releaseUpload, { internalKey, storageId }).catch(() => {});
            }
            const refusal = getAppError(error);
            if (refusal) return `Error: ${refusal.message}`;
            return storageId
              ? `Error: the picture was made but could not be saved as ${path}.`
              : "Error: the picture could not be made in time or was lost on the way. It may have been paid for.";
          }
        });
      } catch (error) {
        console.error("[create-image] stopped", errorLabel(error));
        return `Error: ${getAppError(error)?.message ?? "the picture could not be made."}`;
      }
    },
  });
