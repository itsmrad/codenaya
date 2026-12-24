import type { ReactNode } from "react";

import { PublicShell } from "@/components/landing/public-shell";

import { DocsMenuBar, DocsSidebar } from "./_shell/nav";
import { DOCS_GROUPS, docsHref } from "./_shell/pages";

import "./docs.css";

const NAV = DOCS_GROUPS.map(({ title, pages }) => ({
  title,
  links: pages.map(({ slug, title }) => ({ href: docsHref(slug), title })),
}));

const DocsLayout = ({ children }: { children: ReactNode }) => (
  <PublicShell reading>
    <DocsMenuBar groups={NAV} />
    <div className="docs-frame">
      <DocsSidebar groups={NAV} />
      {children}
    </div>
  </PublicShell>
);

export default DocsLayout;
