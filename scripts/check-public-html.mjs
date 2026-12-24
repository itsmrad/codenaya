import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** Public pages whose prerendered HTML must show an h1 before any JS runs. */
export const PUBLIC_HTML_PAGES = [
  { route: "/", file: "landing.html" },
  { route: "/pricing", file: "pricing.html" },
  { route: "/docs", file: "docs.html" },
  { route: "/privacy", file: "privacy.html" },
  { route: "/terms", file: "terms.html" },
  { route: "/refunds", file: "refunds.html" },
  { route: "/showcase", file: "showcase.html" },
];

const SCRIPT_RE = /<script\b[^>]*>[\s\S]*?<\/script>/gi;
const H1_RE = /<h1\b[^>]*>([\s\S]*?)<\/h1>/i;

export function htmlOutsideScripts(html) {
  return html.replace(SCRIPT_RE, "");
}

/** Drops the `<div hidden>` blocks React streams in and only reveals with JS. */
export function visibleHtml(html) {
  let rest = htmlOutsideScripts(html);
  for (let start; (start = rest.search(/<div hidden\b/i)) !== -1; ) {
    let depth = 0;
    let end = rest.length;
    for (const tag of rest.slice(start).matchAll(/<div\b|<\/div>/gi)) {
      depth += tag[0] === "</div>" ? -1 : 1;
      if (depth === 0) {
        end = start + tag.index + tag[0].length;
        break;
      }
    }
    rest = rest.slice(0, start) + rest.slice(end);
  }
  return rest;
}

export function visibleH1Text(html) {
  const match = visibleHtml(html).match(H1_RE);
  if (!match) return "";
  return match[1].replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();
}

export function checkPublicHtml(appDir) {
  const failures = [];
  for (const page of PUBLIC_HTML_PAGES) {
    const path = resolve(appDir, page.file);
    let html;
    try {
      html = readFileSync(path, "utf8");
    } catch {
      failures.push(`${page.route}: missing ${page.file}`);
      continue;
    }
    const h1 = visibleH1Text(html);
    if (!h1) failures.push(`${page.route}: no <h1> text visible without JS`);
  }
  return failures;
}

const isDirectRun = process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1]);
if (isDirectRun) {
  const appDir = resolve(process.argv[2] ?? ".next/server/app");
  const failures = checkPublicHtml(appDir);
  if (failures.length) {
    for (const failure of failures) console.error(failure);
    process.exit(1);
  }
  console.log(`public HTML h1 ok (${PUBLIC_HTML_PAGES.length} pages)`);
}
