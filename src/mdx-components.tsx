import type { MDXComponents } from "mdx/types";
import Link from "next/link";
import { Fragment, isValidElement, type ComponentProps, type ReactNode } from "react";
import { InfoIcon, TriangleAlertIcon } from "lucide-react";

import { CopyButton } from "@/app/docs/_shell/copy-button";
import { slugify } from "@/app/docs/_shell/content";
import { Keys } from "@/app/docs/_shell/keys";
import { docsHref, docsPage } from "@/app/docs/_shell/pages";
import { Glyph } from "@/components/glyph/glyph";
import type { GlyphName } from "@/components/glyph/glyphs";
import { SHORTCUTS, type ShortcutScope } from "@/lib/shortcuts";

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

/** A table whose rows come from the app's own lists, which Markdown tables can't hold. */
const DataTable = ({ head, rows }: { head: string[]; rows: ReactNode[][] }) => (
  <Table>
    <thead>
      <tr>{head.map((cell) => <th key={cell}>{cell}</th>)}</tr>
    </thead>
    <tbody>
      {rows.map((cells, row) => (
        <tr key={row}>{cells.map((cell, column) => <td key={column}>{cell}</td>)}</tr>
      ))}
    </tbody>
  </Table>
);

const ShortcutTable = ({ scope }: { scope: ShortcutScope }) => (
  <Table>
    <thead>
      <tr>
        {/* The same in every table, so the keys line up down the page. */}
        <th className="w-1/2">Action</th>
        <th>Keys</th>
      </tr>
    </thead>
    <tbody>
      {SHORTCUTS.filter((shortcut) => shortcut.scope === scope).map(({ label, keys }) => (
        <tr key={label}>
          <td>{label}</td>
          <td>
            {keys.map((combo, index) => (
              <Fragment key={combo.join("+")}>
                {index > 0 && " or "}
                <Keys combo={combo.join("+")} />
              </Fragment>
            ))}
          </td>
        </tr>
      ))}
    </tbody>
  </Table>
);

const components: MDXComponents = {
  h2: heading("h2"),
  h3: heading("h3"),
  a: Anchor,
  pre: Pre,
  table: Table,
  DataTable,
  Keys,
  Note,
  PageCards,
  ShortcutTable,
  Warning,
};

export const useMDXComponents = () => components;
