import type { FileUIPart } from "ai";
import { useMutation } from "convex/react";

import { api } from "../../../../convex/_generated/api";
import { Id } from "../../../../convex/_generated/dataModel";

/** Posts one image to an upload URL and returns its storage id. `file.url` is a data or blob URL. */
export const uploadImage = async (file: Pick<FileUIPart, "url" | "mediaType">, uploadUrl: Promise<string>) => {
  const body = await (await fetch(file.url)).blob();
  const result = await fetch(await uploadUrl, {
    method: "POST",
    headers: { "Content-Type": file.mediaType },
    body,
  });
  if (!result.ok) {
    throw new Error("Image upload failed");
  }
  const { storageId } = (await result.json()) as { storageId: Id<"_storage"> };
  return storageId;
};

/**
 * Uploads composer images to Convex storage and registers them to the
 * project, returning their storage ids for the send request. The composer
 * hands files over as data URLs.
 */
export const useUploadChatImages = (projectId: Id<"projects">) => {
  const generateUploadUrl = useMutation(api.chatImages.generateUploadUrl);
  const register = useMutation(api.chatImages.register);

  return (files: FileUIPart[]) =>
    Promise.all(
      files.map(async (file) => {
        const storageId = await uploadImage(file, generateUploadUrl({ projectId }));
        const error = await register({ projectId, storageId });
        if (error) {
          throw new Error(error);
        }
        return storageId;
      }),
    );
};
