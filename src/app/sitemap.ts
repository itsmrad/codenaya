import type { MetadataRoute } from "next";
import { connection } from "next/server";
import { fetchQuery } from "convex/nextjs";

import { profilePath } from "@/features/showcase/handle";
import { appUrl } from "@/lib/app-url";

import { api } from "../../convex/_generated/api";
import { DOCS_PAGES, docsHref } from "./docs/_shell/pages";

const STATIC_PATHS = ["/", "/showcase", "/pricing", "/privacy", "/terms", "/refunds"];

/** The public pages, the published showcase entries and their creators' profiles. */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  // The Convex client calls Math.random(), which must not run while prerendering.
  await connection();
  const { entries, handles } = await fetchQuery(api.showcase.getSitemap);
  const url = (path: string) => new URL(path, appUrl).toString();
  return [
    ...STATIC_PATHS.map((path) => ({ url: url(path) })),
    ...DOCS_PAGES.map(({ slug }) => ({ url: url(docsHref(slug)) })),
    ...entries.map(({ id, publishedAt }) => ({ url: url(`/showcase/${id}`), lastModified: new Date(publishedAt) })),
    ...handles.map((handle) => ({ url: url(profilePath(handle)) })),
  ];
}
