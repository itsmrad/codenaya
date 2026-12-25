import ky from "ky";

import { convex } from "@/lib/convex-client";

import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";

// ky defaults to 10 s, which a large binary on a slow link can miss.
export const UPLOAD_TIMEOUT_MS = 60_000;

/** Stores a binary file's bytes in Convex storage. */
export async function uploadBlob(
  internalKey: string,
  body: Buffer<ArrayBuffer>,
  timeout = UPLOAD_TIMEOUT_MS,
  contentType = "application/octet-stream",
) {
  const uploadUrl = await convex.mutation(api.system.generateUploadUrl, { internalKey });
  const { storageId } = await ky
    .post(uploadUrl, {
      headers: { "Content-Type": contentType },
      body,
      timeout,
    })
    .json<{ storageId: Id<"_storage"> }>();
  return storageId;
}
