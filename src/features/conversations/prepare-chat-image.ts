import { CHAT_IMAGE_TYPES, MAX_CHAT_IMAGE_BYTES, isChatImageType } from "./chat-images";

/**
 * Turns pictures the server would refuse into JPEG, with the browser's own
 * decoder: phone photos (HEIC, HEIF, AVIF) and files over the size limit. Phone
 * JPEGs are redrawn too, because their metadata can hold where they were taken.
 */

const PHONE_PHOTO_TYPE = /^image\/(hei[cf]|avif)/;
// Browsers that don't know a format report no type, so the name counts as well.
const PHONE_PHOTO_NAME = /\.(hei[cf]|avif)$/i;

/** For the file picker. Not `image/*`: with it, iPhones stop handing over photos as JPEG themselves. */
export const CHAT_IMAGE_ACCEPT = [
  ...CHAT_IMAGE_TYPES,
  "image/heic", "image/heif", "image/avif",
  ".heic", ".heif", ".avif",
].join(",");

/** Longest side of a redrawn picture, in pixels. */
const MAX_SIDE = 2048;

const redrawn = async (file: File): Promise<File> => {
  // Turned the way the photo was held.
  const bitmap = await createImageBitmap(file);
  let blob: Blob | null;
  try {
    const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext("2d")!;
    // JPEG has no transparency; without this, clear parts turn black.
    context.fillStyle = "#fff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.imageSmoothingQuality = "high";
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.9));
  } finally {
    // A phone photo takes tens of megabytes decoded.
    bitmap.close();
  }
  if (!blob || !isChatImageType(blob.type) || blob.size > MAX_CHAT_IMAGE_BYTES) {
    throw new Error("Could not make a JPEG of this picture");
  }
  return new File([blob], file.name, { type: blob.type });
};

/**
 * False only for a JPEG that carries no camera data (Exif, XMP or IPTC, in its
 * APP1 and APP13 blocks). A file that isn't a JPEG inside, such as a renamed
 * HEIC, needs redrawing too.
 */
export const jpegNeedsRedraw = (bytes: Uint8Array): boolean => {
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return true;
  let at = 2;
  while (at + 3 < bytes.length && bytes[at] === 0xff) {
    const marker = bytes[at + 1];
    if (marker === 0xe1 || marker === 0xed) return true;
    // The pixels start: no more metadata.
    if (marker === 0xda) return false;
    // 0xff can be padding before a marker.
    at += marker === 0xff ? 1 : 2 + (bytes[at + 2] << 8) + bytes[at + 3];
  }
  // Blocks that can't be followed may hide some.
  return true;
};

/** Null when the picture can go as it is; otherwise the work that makes it sendable, which throws if the browser can't. */
export const prepareChatImage = (file: File): (() => Promise<File>) | null => {
  if (PHONE_PHOTO_TYPE.test(file.type) || PHONE_PHOTO_NAME.test(file.name) || file.size > MAX_CHAT_IMAGE_BYTES) {
    return () => redrawn(file);
  }
  if (file.type !== "image/jpeg") return null;
  return async () => (jpegNeedsRedraw(new Uint8Array(await file.arrayBuffer())) ? redrawn(file) : file);
};

type Refused = Pick<File, "name" | "type">[];
const quoted = (files: Refused) => files.map(({ name }) => `“${name}”`).join(", ");

/** Why files weren't attached, and what to do about it. */
export const refusedImagesMessage = (code: "accept" | "max_file_size" | "prepare", files: Refused, takes: "pictures" | "text too" = "text too") => {
  if (code !== "prepare") {
    return `Can't attach ${quoted(files)}. Attach PNG, JPEG, WebP, GIF, HEIC or AVIF pictures${takes === "pictures" ? "" : ", or TXT, Markdown, CSV or JSON files"}.`;
  }
  const heic = files.some(({ name, type }) => /^image\/hei[cf]/.test(type) || /\.hei[cf]$/i.test(name));
  return `This browser can't read ${quoted(files)}. Save it as JPEG and attach it again${heic ? ", or open Codenaya in Safari" : ""}.`;
};
