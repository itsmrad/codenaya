import { contrastRatio, toHex } from "@/features/projects/theme";
import type { ProjectFile } from "@/features/sandbox-preview/server/project-sandbox";

import { DESIGN_KITS, type DesignKitName } from "../../design-kits";
import type { DesignKit } from "../../design-kits/kit";
import { asks } from "./banned-styles";

/**
 * Four design faults a plain read of the code finds without a model: text
 * under 14px, theme colours that cannot be read on each other, a sidebar that
 * does not collapse, and leftovers of the design kit's example. Runs next to `bannedStyles` on files checkBuild has
 * already read, and never fails the check. When in doubt it says nothing.
 */

const UI_FILE = /^src\/.+\.(?:[cm]?[jt]sx|css)$/;
/** Files the starter brings, shadcn's parts among them, keep their sizes. */
const VENDORED = /^src\/(?:components\/(?:ui\/|error-boundary\.tsx$)|routes\/__root\.tsx$)/;
const THEME_FILE = /^src\/(?:index|globals|app\/globals|styles\/(?:app|globals))\.css$/;
const MAX_LINES = 8;
const MIN_PX = 14;

const px = (value: string, unit: string) => Number(value) * (unit === "px" ? 1 : 16);

const smallText = (files: ProjectFile[]) => {
  const scale = files.filter(({ path }) => THEME_FILE.test(path)).map(({ content }) => content.match(/--text-xs:\s*([\d.]+)(px|rem)/)).find(Boolean);
  const xsIsSmall = !scale || px(scale[1], scale[2]) < MIN_PX;
  return files.flatMap(({ path, content }) => content.split("\n").flatMap((line, index) => {
    const sizes = [...line.matchAll(/\btext-\[([\d.]+)(px|rem)\]|\bfont-size:\s*([\d.]+)(px|rem)/g)].map(([, a, unitA, b, unitB]) => px(a ?? b, unitA ?? unitB));
    return (xsIsSmall && /(?<![\w-])text-xs(?![\w-])/.test(line)) || sizes.some((size) => size < MIN_PX) ? [`${path}:${index + 1}: ${line.trim().slice(0, 120)}`] : [];
  }));
};

const PAIRS = [
  ["foreground", "background"], ["card-foreground", "card"], ["popover-foreground", "popover"], ["primary-foreground", "primary"],
  ["secondary-foreground", "secondary"], ["accent-foreground", "accent"], ["muted-foreground", "background"], ["muted-foreground", "card"],
  ["sidebar-foreground", "sidebar"], ["sidebar-primary-foreground", "sidebar-primary"],
];

const tokensOf = (css: string, selector: string): Record<string, string> => Object.fromEntries(
  [...css.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{};]+)\{([^{}]*)\}/g)]
    .filter(([, name]) => name.split(",").some((part) => part.trim() === selector))
    .flatMap(([, , body]) => [...body.matchAll(/--([\w-]+):\s*([^;]+)/g)].map(([, name, value]) => [name, value.trim()])),
);

const weakContrast = (files: ProjectFile[]) => files.filter(({ path }) => THEME_FILE.test(path)).flatMap(({ path, content }) => {
  const light = tokensOf(content, ":root");
  const dark = tokensOf(content, ".dark");
  return ([["light", light], ["dark", Object.keys(dark).length ? { ...light, ...dark } : {}]] as [string, Record<string, string>][]).flatMap(([mode, tokens]) => {
    const color = (name: string) => toHex((tokens[name] ?? "").replace(/^var\(--([\w-]+)\)$/, (_, other: string) => tokens[other] ?? ""));
    return PAIRS.flatMap(([text, on]) => {
      const [front, back] = [color(text), color(on)];
      const ratio = front && back ? contrastRatio(front, back) : 21;
      // Rounded as people read it: 4.46 is not worth a round.
      return ratio < 4.45 ? [`${path}, ${mode}: --${text} on --${on} is ${ratio.toFixed(1)}:1`] : [];
    });
  });
});

/** Files with a sidebar of links, when nothing in the app folds one. */
const fixedSidebar = (files: ProjectFile[]) => {
  const sidebars = files.filter(({ content }) => /<aside\b/.test(content) && /<nav\b|<NavLink\b/.test(content));
  const folds = files.some(({ content }) => /collaps|SidebarTrigger|PanelLeft|(?:toggle|fold|slim|mini|expand)\w*(?:Sidebar|Nav|Menu)|sidebar\w*(?:open|fold|slim|mini|expand)/i.test(content));
  return folds ? [] : sidebars.map(({ path }) => path);
};

/** What the app still holds of its kit's example, unless the app is about the same thing; and places left without a drawing. */
const kitLeftovers = (files: ProjectFile[], userWords: string, kit: DesignKit) => {
  // Shorter paths are ticks and arrows.
  const drawings = [...kit.code.matchAll(/\bd="([^"]{16,})"/g)].map(([, path]) => path);
  const sameSubject = kit.sample.topic.test(userWords);
  return files.flatMap(({ path, content }) => [
    ...(content.includes("DRAW HERE") ? [`${path}: a DRAW HERE comment is still there. Put this app's own things there, each as one clear outline with at most 3 details inside, or as a real photo, or as large type on a flat field. Then remove the comment.`] : []),
    ...(!sameSubject && drawings.some((drawing) => content.includes(drawing)) ? [`${path}: this drawing is from the example (${kit.sample.about}). Draw this app's own things instead.`] : []),
    ...(sameSubject ? [] : kit.sample.names.filter((name) => content.includes(name)).map((name) => `${path}: "${name}" is from the example (${kit.sample.about}). Write what fits this app.`)),
  ]);
};

/** The faults as short lines for the agent; `userWords` is all the user wrote for this app, `kit` the design kit it was given. */
export const designFaults = (allFiles: ProjectFile[], userWords: string, kit: DesignKitName | null = null): string[] => {
  const files = allFiles.filter(({ path }) => UI_FILE.test(path) && !VENDORED.test(path));
  const small = asks(userWords, /\b(?:(?:small|tiny|little) (?:text|type|print|fonts?|letters)|dense|compact|(?:8|9|1[0-3]) ?px)\b/i) ? [] : smallText(files);
  const sidebars = asks(userWords, /\b(?:fixed|permanent|always (?:open|visible|shown)) (?:left |right )?(?:sidebar|side ?bar|menu|navigation)|(?:sidebar|menu|navigation) (?:is |stays? |that (?:is|stays) )?(?:always |fixed|permanent)/i) ? [] : fixedSidebar(files);
  return [
    ...(small.length ? [`Text under ${MIN_PX}px. Use text-sm or larger:\n  ${small.slice(0, MAX_LINES).join("\n  ")}${small.length > MAX_LINES ? `\n  and ${small.length - MAX_LINES} more lines` : ""}`] : []),
    ...weakContrast(files).map((line) => `${line}, it must be at least 4.5:1. Change one of the two tokens.`),
    ...(kit ? kitLeftovers(files, userWords, DESIGN_KITS[kit]).slice(0, MAX_LINES) : []),
    ...sidebars.map((path) => `${path}: the sidebar cannot collapse. Add a button that folds it to icons and keep the choice in localStorage.`),
  ];
};

const WARNING = "Design check:";
/** Appended once per run to a passing checkBuild result. */
export const designWarning = (faults: string[]) =>
  `\n${WARNING} the build works, but these are hard to read, use or find. Fix them, then call checkBuild once more:\n- ${faults.join("\n- ")}`;
export const hasDesignWarning = (result: unknown) => typeof result === "string" && result.includes(`\n${WARNING}`);
