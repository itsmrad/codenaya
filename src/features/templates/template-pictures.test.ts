import { existsSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { getTemplateSeedFiles } from "./seed-files";
import { readTemplateSource } from "./server/template-source";
import { TEMPLATE_FINGERPRINTS, filesFingerprint, templatePicture, untouchedTemplate } from "./template-pictures";
import { STARTER_TEMPLATES } from "./templates";

describe("template pictures", () => {
  it("belong to the templates as they are now", async () => {
    const now = await Promise.all(STARTER_TEMPLATES.map(async (template) =>
      [template.id, filesFingerprint(getTemplateSeedFiles(template, await readTemplateSource(template.id)))]));
    // Failing? Take new pictures (see TEMPLATE_FINGERPRINTS), then copy these.
    expect(TEMPLATE_FINGERPRINTS).toEqual(Object.fromEntries(now));
  });

  it.each(STARTER_TEMPLATES)("$id has one for a wide preview and one for a phone", ({ id }) => {
    for (const size of ["wide", "phone"] as const) {
      expect(existsSync(path.join(process.cwd(), "public", templatePicture(id, size)))).toBe(true);
    }
  });

  it("are for untouched files only, in any order", async () => {
    const [template] = STARTER_TEMPLATES;
    const files = getTemplateSeedFiles(template, await readTemplateSource(template.id));
    expect(untouchedTemplate([...files].reverse())).toBe(template.id);
    expect(untouchedTemplate(files.slice(1))).toBeUndefined();
    expect(untouchedTemplate([...files, { path: "notes.md", content: "" }])).toBeUndefined();
    expect(untouchedTemplate(files.map((file) => (file.path === "src/brand.ts" ? { ...file, content: "export const BRAND_NAME = \"Acme\";\n" } : file)))).toBeUndefined();
    expect(untouchedTemplate([])).toBeUndefined();
  });
});
