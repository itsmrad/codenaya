import { hasPendingIntent, savePendingIntent, takePendingIntent } from "@/lib/pending-intent";

/**
 * A repo from an "Open in Codenaya" link (/import) opened while signed out, or
 * one that needs GitHub connected first, kept across the redirects so the
 * dashboard can open the import dialog when the user is back. Empty when the
 * visitor only chose to import: the dialog then opens without an address.
 */
export const savePendingImport = (repo: string) =>
  savePendingIntent({ kind: "import", repo });

export const hasPendingImport = () => hasPendingIntent("import");

/** Returns the saved repo at most once: reading it also clears it. */
export const takePendingImport = (): string | null => {
  const repo = takePendingIntent("import")?.repo;
  return typeof repo === "string" ? repo : null;
};
