import type { SeedFile } from "./seed-files";
import type { STARTER_TEMPLATES } from "./templates";

/**
 * A picture of each template, to look at while its app starts (#362). Made by
 * `npm run check:templates -- --pictures <folder>`, which CI runs too. A picture belongs to
 * exactly these files: when a template or the starter changes, a test fails here until both
 * the pictures and the fingerprints are new.
 */
export const TEMPLATE_FINGERPRINTS: Record<(typeof STARTER_TEMPLATES)[number]["id"], string> = {
  "landing-page": "lt0spj",
  "saas-dashboard": "5gfzzt",
  portfolio: "12m6g55",
  blog: "1x9c014",
  "ecommerce-storefront": "m6cok4",
  "admin-crud": "1dgl0ko",
};

/** FNV-1a over the files in path order; tells versions apart, keeps nothing safe. */
export const filesFingerprint = (files: readonly SeedFile[]) => {
  let hash = 0x811c9dc5;
  for (const { path, content } of [...files].sort((a, b) => (a.path < b.path ? -1 : 1))) {
    for (const char of `${path}\0${content}\0`) hash = Math.imul(hash ^ char.codePointAt(0)!, 0x01000193) >>> 0;
  }
  return hash.toString(36);
};

/** The template whose files these are, untouched. Undefined once anything was changed, added or removed. */
export const untouchedTemplate = (files: readonly SeedFile[]): string | undefined => {
  if (!files.some(({ path }) => path === "src/brand.ts")) return undefined;
  const fingerprint = filesFingerprint(files);
  return Object.entries(TEMPLATE_FINGERPRINTS).find(([, known]) => known === fingerprint)?.[0];
};

export const templatePicture = (id: string, size: "wide" | "phone") => `/templates/${id}-${size}.webp`;
