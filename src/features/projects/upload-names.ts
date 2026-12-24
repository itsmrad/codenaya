import { isSecretPath } from "../../../convex/secretFiles";

/** A single path segment the explorer can store: no separators, no `.` / `..`. */
export const uploadEntryName = (raw: string): string | null => {
  const name = raw.trim();
  if (!name || name === "." || name === ".." || name.length > 255) return null;
  if (/[\\/\0]/.test(name)) return null;
  return name;
};

export const isSecretUploadName = (name: string) => isSecretPath(name);

/** `logo.png` → `logo (2).png`, then `(3)`, skipping names already taken. */
export const keepBothName = (name: string, taken: Iterable<string>) => {
  const used = new Set(taken);
  if (!used.has(name)) return name;
  const dot = name.lastIndexOf(".");
  const stem = dot > 0 ? name.slice(0, dot) : name;
  const ext = dot > 0 ? name.slice(dot) : "";
  for (let n = 2; n < 10_000; n++) {
    const candidate = `${stem} (${n})${ext}`;
    if (!used.has(candidate)) return candidate;
  }
  return `${stem} (${Date.now()})${ext}`;
};

/** Decode a blob as text the editor can open, or null when it is binary. */
export const textFromUploadBytes = (bytes: Uint8Array): string | null => {
  if (bytes.includes(0)) return null;
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
};
