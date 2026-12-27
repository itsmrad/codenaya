/**
 * Pictures of kits and looks, all with the same content, and contact sheets of them. No model, no sandbox.
 *   npm run sheets:looks -- <folder> [--as website|app] [--both] [id ...]
 * An id is a kit ("swiss-grid"), the name of a look ("Old corner bakery"), a file of looks ("history") or "kits".
 * Without one: every kit. --both adds the other mode. The folder must lie outside the repo.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { chromium, type Browser } from "playwright";

import { DESIGN_KITS, isDesignKit, type Look } from "../../src/features/conversations/design-kits";
import { worldNamed } from "../../src/features/conversations/design-kits/style";
import * as worlds from "../../src/features/conversations/design-kits/worlds";
import { hasDemo, pageOf } from "./page";

const PAGES_AT_ONCE = 4;
const PER_SHEET = 20;
const WIDTHS = [1440, 390];

const [folder, ...rest] = process.argv.slice(2);
const as = rest.includes("--as") ? rest[rest.indexOf("--as") + 1] : "website";
const ids = rest.filter((word, index) => !word.startsWith("--") && rest[index - 1] !== "--as");
const out = resolve(folder ?? ".");
if (!folder || !relative(process.cwd(), out).startsWith("..")) throw new Error("Usage: npm run sheets:looks -- <folder outside the repo> [--as website|app] [--both] [id ...]");
mkdirSync(out, { recursive: true });

const kits = Object.keys(DESIGN_KITS);
const names = (ids.length > 0 ? ids : ["kits"]).flatMap((id) => (id === "kits" ? kits : worlds.FILES[id]?.map(([name]) => name) ?? [id]));
const lookOf = (id: string): Look => {
  const look = isDesignKit(id) ? id : worldNamed(id, `a ${as}`, "sheet");
  if (!look) throw new Error(`No kit and no look is called "${id}"`);
  return look;
};
const kitOf = (look: Look) => (typeof look === "string" ? look : look.kit);
const content = JSON.parse(readFileSync(join(import.meta.dirname, "content.json"), "utf8"));
const fileOf = (id: string, width: number, mode: string) => `${id.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-${width}-${mode}.png`;

/** The modes this look was shown in, the one it opens in first; none when it failed. */
const shoot = async (browser: Browser, id: string): Promise<string[]> => {
  const look = lookOf(id);
  if (!hasDemo(kitOf(look))) throw new Error(`${kitOf(look)} has no page in demos/`);
  const { js, css, fonts, opensDark, bothModes } = await pageOf(look, "sheet", content);
  const first = opensDark ? "dark" : "light";
  const modes = bothModes && rest.includes("--both") ? [first, first === "dark" ? "light" : "dark"] : [first];
  for (const mode of modes) for (const width of WIDTHS) {
    const page = await browser.newPage({ viewport: { width, height: width > 800 ? 900 : 844 }, reducedMotion: "reduce" });
    const errors: string[] = [];
    page.on("pageerror", ({ message }) => errors.push(message));
    await page.addInitScript({ content: `window.__content = ${JSON.stringify(content)}; try { localStorage.setItem("theme", "${mode}"); } catch {}` });
    await page.route("http://look.test/", (route) => route.fulfill({
      contentType: "text/html",
      body: `<!doctype html><html lang="en" class="${mode}"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><link rel="stylesheet" href="${fonts.replace(/&/g, "&amp;")}"><style>${css}</style><body><div id="root"></div><script>${js.replace(/<\/script/g, "<\\/script")}</script></body></html>`,
    }));
    await page.goto("http://look.test/", { waitUntil: "load" });
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    await page.waitForTimeout(300);
    await page.screenshot({ path: join(out, fileOf(id, width, mode)) });
    await page.close();
    if (errors.length > 0) throw new Error(errors[0]);
  }
  return modes;
};

/** One picture of up to PER_SHEET looks: each on a computer and on a phone, its name below. */
const sheet = async (browser: Browser, shown: { id: string; mode: string }[], file: string) => {
  const page = await browser.newPage({ viewport: { width: 2560, height: 1000 } });
  const picture = (id: string, width: number, mode: string) => `<img src="data:image/png;base64,${readFileSync(join(out, fileOf(id, width, mode))).toString("base64")}" style="height:284px">`;
  await page.setContent(`<body style="margin:0;padding:16px;background:#ddd;font:600 18px sans-serif;display:grid;grid-template-columns:repeat(4,1fr);grid-auto-rows:max-content;gap:20px">${shown.map(({ id, mode }) =>
    `<div style="overflow:hidden"><div style="display:flex;gap:6px">${WIDTHS.map((width) => picture(id, width, mode)).join("")}</div>${id}, ${mode}</div>`).join("")}</body>`, { waitUntil: "load" });
  await page.screenshot({ path: join(out, file), fullPage: true });
  await page.close();
};

const browser = await chromium.launch();
const shown = new Map<string, string[]>();
const failed: string[] = [];
const queue = [...new Set(names)];
await Promise.all(Array.from({ length: PAGES_AT_ONCE }, async () => {
  for (let id = queue.shift(); id !== undefined; id = queue.shift()) {
    try {
      shown.set(id, await shoot(browser, id));
    } catch (error) {
      failed.push(`${id}: ${String(error).split("\n")[0]}`);
    }
  }
}));
const all = [...new Set(names)].flatMap((id) => (shown.get(id) ?? []).map((mode) => ({ id, mode })));
for (let at = 0; at < all.length; at += PER_SHEET) await sheet(browser, all.slice(at, at + PER_SHEET), `contact-${String(at / PER_SHEET + 1).padStart(2, "0")}.png`);
await browser.close();
writeFileSync(join(out, "failed.txt"), failed.join("\n"));
console.log(`${shown.size} shown in ${out}${failed.length > 0 ? `\nFailed:\n${failed.join("\n")}` : ""}`);
if (failed.length > 0) process.exitCode = 1;
