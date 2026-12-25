import { buildPlanMessage } from "./plan-mode";

/**
 * The short plan of a new app that its owner edits before the first build
 * (#351): its pages and the data it keeps. Drafted by `/api/blueprint`, never
 * stored; the edited rows go out with the first prompt. Pure, so the limits
 * and the text are unit-tested.
 */

export interface BlueprintRow {
  name: string;
  /** What people do on the page, or what is kept. */
  about: string;
}

export interface Blueprint {
  pages: BlueprintRow[];
  data: BlueprintRow[];
}

export const MAX_ROW_NAME_LENGTH = 40;
export const MAX_ROW_ABOUT_LENGTH = 160;
/** Most rows the model may draft; the owner can go on to `MAX_ROWS`. */
export const MAX_DRAFT_ROWS = { pages: 8, data: 6 };
export const MAX_ROWS = { pages: 12, data: 10 };

const line = (text: string) => text.replace(/\s+/g, " ").trim();
const cut = (text: string, max: number) => [...line(text)].slice(0, max).join("").trim();

const cleanRows = (rows: readonly BlueprintRow[], max: number) => {
  const seen = new Set<string>();
  return rows
    .map(({ name, about }) => ({ name: cut(name, MAX_ROW_NAME_LENGTH), about: cut(about, MAX_ROW_ABOUT_LENGTH) }))
    .filter(({ name }) => {
      const key = name.toLowerCase();
      if (!key || seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, max);
};

/** The model's draft within the limits, without empty or double rows. Null when no page is left. */
export function cleanBlueprint({ pages, data }: Blueprint): Blueprint | null {
  const clean = { pages: cleanRows(pages, MAX_DRAFT_ROWS.pages), data: cleanRows(data, MAX_DRAFT_ROWS.data) };
  return clean.pages.length ? clean : null;
}

const items = (rows: readonly BlueprintRow[]) =>
  rows
    .map(({ name, about }) => [line(name), line(about)].filter(Boolean).join(": "))
    .filter(Boolean)
    .map((text) => `- [ ] ${text}`);

/** The build request for the rows as they stand, to go below the first prompt. Null without a page. */
export function blueprintMessage({ pages, data }: Blueprint): string | null {
  const pageItems = items(pages);
  if (!pageItems.length) return null;
  const dataItems = items(data);
  return buildPlanMessage(
    [
      "I checked this plan myself. Where it differs from the text above, follow the plan. Build all of its pages and no others.",
      `### Pages\n${pageItems.join("\n")}`,
      ...(dataItems.length ? [`### Data\n${dataItems.join("\n")}`] : []),
    ].join("\n\n"),
  );
}
