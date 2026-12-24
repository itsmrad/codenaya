/** Decode bytes as text the editor can open, or null when they are not UTF-8. */
export const textFromUtf8Bytes = (bytes: Uint8Array): string | null => {
  if (bytes.includes(0)) return null;
  try {
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    return null;
  }
};
