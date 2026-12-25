import { convex } from "@/lib/convex-client";
import { errorLabel } from "@/lib/convex-error";
import { uploadBlob } from "@/lib/upload-blob";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";

const UPLOAD_MS = 10_000;

/** Puts a JPEG of the app's first page on the project's card, in place of the last one. Never throws: the check it comes from stands without it. */
export const saveCover = async (internalKey: string, projectId: Id<"projects">, picture: Uint8Array) => {
  let storageId: Id<"_storage"> | undefined;
  try {
    storageId = await uploadBlob(internalKey, Buffer.from(picture), UPLOAD_MS, "image/jpeg");
    if (await convex.mutation(api.projectPictures.saveCover, { internalKey, projectId, storageId })) return;
  } catch (error) {
    console.error("[save-cover] could not save the picture", errorLabel(error));
  }
  if (storageId) await convex.mutation(api.system.releaseUpload, { internalKey, storageId }).catch(() => {});
};
