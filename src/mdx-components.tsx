import type { MDXComponents } from "mdx/types";
import Link from "next/link";
import { isValidElement, type ComponentProps, type ReactNode } from "react";
import { InfoIcon, TriangleAlertIcon } from "lucide-react";

import { CopyButton } from "@/app/docs/_shell/copy-button";
import { slugify } from "@/app/docs/_shell/content";
import { Keys } from "@/app/docs/_shell/keys";
import { docsHref, docsPage } from "@/app/docs/_shell/pages";
import { Glyph } from "@/components/glyph/glyph";
import type { GlyphName } from "@/components/glyph/glyphs";

const textOf = (node: ReactNode): string => {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(textOf).join("");
  return isValidElement<{ children?: ReactNode }>(node) ? textOf(node.props.children) : "";
};

const heading = (Tag: "h2" | "h3") => {
  const Heading = ({ children }: { children?: ReactNode }) => {
    const id = slugify(textOf(children));
    return (
      <Tag id={id}>
        <a href={`#${id}`}>{children}</a>
      </Tag>
    );
  };
  return Heading;
};

/** What a code block holds, from the word after its opening fence. */
const CODE_LABELS: Record<string, string> = {
  prompt: "Prompt",
  bash: "Terminal",
  md: "Markdown",
  env: "Environment variables",
  sql: "SQL",
  json: "JSON",
  js: "JavaScript",
  ts: "TypeScript",
  html: "HTML",
};

const Pre = ({ children }: { children?: ReactNode }) => {
  const language = isValidElement<{ className?: string }>(children)
    ? children.props.className?.replace("language-", "")
    : undefined;
  return (
    <figure className="docs-code" data-language={language}>
      <figcaption>
        {(language && CODE_LABELS[language]) ?? "Text"}
        <CopyButton text={textOf(children).trimEnd()} />
      </figcaption>
      <pre tabIndex={0}>{children}</pre>
    </figure>
  );
};

const Anchor = ({ href = "", ...props }: ComponentProps<"a">) =>
  /^https?:/.test(href) ? (
    <a href={href} target="_blank" rel="noopener noreferrer" {...props} />
  ) : (
    <Link href={href} {...props} />
  );

const Table = (props: ComponentProps<"table">) => (
  <div className="docs-table">
    <table {...props} />
  </div>
);

const Note = ({ children }: { children: ReactNode }) => (
  <aside className="docs-callout">
    <InfoIcon role="img" aria-label="Note" />
    <div>{children}</div>
  </aside>
);

const Warning = ({ children }: { children: ReactNode }) => (
  <aside className="docs-callout" data-tone="warning">
    <TriangleAlertIcon role="img" aria-label="Warning" />
    <div>{children}</div>
  </aside>
);

/** Links to other docs pages, with their own titles and descriptions: `[["quickstart", "writing"], …]`. */
const PageCards = ({ pages }: { pages: [slug: string, glyph: GlyphName][] }) => (
  <ul className="docs-cards">
    {pages.map(([slug, glyph]) => {
      const { title, description } = docsPage(slug);
      return (
        <li key={slug}>
          <Link href={docsHref(slug)}>
            <Glyph name={glyph} size={20} />
            <strong>{title}</strong>
            <span>{description}</span>
          </Link>
        </li>
      );
    })}
  </ul>
);

const components: MDXComponents = {
  h2: heading("h2"),
  h3: heading("h3"),
  a: Anchor,
  pre: Pre,
  table: Table,
  Keys,
  Note,
  PageCards,
  Warning,
};

export const useMDXComponents = () => components;
