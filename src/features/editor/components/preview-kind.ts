const IMAGE_EXT = new Set(["png", "jpg", "jpeg", "gif", "webp", "bmp", "ico", "avif", "svg"]);

const extension = (name: string) => {
  const dot = name.lastIndexOf(".");
  return dot === -1 ? "" : name.slice(dot + 1).toLowerCase();
};

export const previewKind = (name: string): "image" | "pdf" | "table" | "markdown" | null => {
  const ext = extension(name);
  if (IMAGE_EXT.has(ext)) return "image";
  if (ext === "pdf") return "pdf";
  if (ext === "csv" || ext === "tsv") return "table";
  if (ext === "md" || ext === "markdown") return "markdown";
  return null;
};

export const tableDelimiter = (name: string): "," | "\t" =>
  extension(name) === "tsv" ? "\t" : ",";

export const UNDISPLAYABLE =
  "The file is not displayed in the text editor because it is either binary or uses an unsupported text encoding.";

export const isHttpUrl = (url: string) => {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
};
