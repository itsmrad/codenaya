/**
 * What a problem report may hold. Shared by the dialog, /api/feedback and
 * Convex, so it stays free of path aliases.
 */

export const MAX_REPORT_MESSAGE_LENGTH = 4000;
export const MAX_REPORT_DETAIL_LENGTH = 500;
export const MAX_REPORT_REQUEST_ID_LENGTH = 64;

/** The only technical details a report can carry, in display order. */
export const DETAIL_LABELS = {
  page: "Page",
  projectId: "Project ID",
  version: "App version",
  browser: "Browser",
  window: "Window size",
} as const;

export type DetailKey = keyof typeof DETAIL_LABELS;
export type TechnicalDetails = Partial<Record<DetailKey, string>>;

export const DETAIL_KEYS = Object.keys(DETAIL_LABELS) as DetailKey[];

/** Dropping Project ID also drops Page: the path still holds `/projects/<id>`. */
export const withoutDetail = (details: TechnicalDetails, key: DetailKey): TechnicalDetails => ({
  ...details,
  [key]: undefined,
  ...(key === "projectId" ? { page: undefined } : {}),
});

/** Cut here, not on the server, so the user sees exactly what is sent. */
export const technicalDetails = ({
  pathname,
  userAgent,
  width,
  height,
  version,
}: {
  pathname: string;
  userAgent: string;
  width: number;
  height: number;
  version?: string;
}): TechnicalDetails => {
  // A path never holds the query, so no query value can get in.
  const page = pathname.slice(0, MAX_REPORT_DETAIL_LENGTH);
  const projectId = /^\/projects\/([^/]+)/.exec(page)?.[1];
  return {
    page,
    ...(projectId ? { projectId } : {}),
    ...(version ? { version: version.slice(0, 7) } : {}),
    browser: userAgent.slice(0, MAX_REPORT_DETAIL_LENGTH),
    window: `${width} × ${height}`,
  };
};
