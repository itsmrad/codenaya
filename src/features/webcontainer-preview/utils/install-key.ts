import { bootPlan } from "@/features/sandbox-preview/utils/boot-plan";

/** Every package.json field `npm install` reads packages from. */
const INSTALL_FIELDS = ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies", "overrides"];

/**
 * What the last install depended on: a different key means the packages in the
 * container are out of date. Null while package.json can't be read, e.g. half-written.
 */
export const installKey = (files: { path: string; content: string }[]): string | null => {
  const plan = bootPlan(files.map((file) => file.path));
  if (plan !== "npm") return plan;
  try {
    const pkg = JSON.parse(files.find((file) => file.path === "package.json")?.content ?? "");
    return JSON.stringify(INSTALL_FIELDS.map((field) => pkg[field] ?? null));
  } catch {
    return null;
  }
};
