import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { DocsPage, docsMetadata } from "../_shell/docs-page";
import { DOCS_PAGES } from "../_shell/pages";

type Props = { params: Promise<{ slug: string }> };

export const generateStaticParams = () => DOCS_PAGES.flatMap(({ slug }) => (slug ? [{ slug }] : []));

const knownSlug = async (params: Props["params"]) => {
  const { slug } = await params;
  return DOCS_PAGES.some((page) => page.slug === slug) ? slug : notFound();
};

export const generateMetadata = async ({ params }: Props): Promise<Metadata> => docsMetadata(await knownSlug(params));

const DocsTopic = async ({ params }: Props) => <DocsPage slug={await knownSlug(params)} />;

export default DocsTopic;
