import { appendFileSync } from "node:fs";
import path from "node:path";

import { type Browser, test } from "@playwright/test";

import { ALICE, App } from "./harness";

const { SCENE, PROFILE, VISITS, OUT, VERSION, ROUND, PORT } = process.env as Record<string, string>;
const base = `http://localhost:${PORT}`;
// The connection and processor Lighthouse uses for its desktop and mobile scores.
const profile = {
  laptop: { viewport: { width: 1440, height: 900 }, cpu: 1, latency: 40, kbps: 10_240 },
  phone: { viewport: { width: 390, height: 844 }, cpu: 4, latency: 150, kbps: 1_638.4 },
}[PROFILE as "laptop" | "phone"];
const CODE = "export const App = () => <main>Opening hours: 8 to 6</main>;";
const LAST = "The opening hours are on the page now.";

const visit = async (browser: Browser) => {
  const context = await browser.newContext({ viewport: profile.viewport, colorScheme: "light", baseURL: base });
  const page = await context.newPage();
  const app = new App(page, "perf");
  await app.start("light");
  app.routes["/api/sandbox"] = () => new Response(`${JSON.stringify({ type: "ready", sandboxId: "harness", previewUrl: `${base}/logo.svg` })}\n`);
  await app.t.run(async (ctx) => {
    for (let i = 0; i < 12; i++) await ctx.db.insert("projects", { name: `Shop ${i}`, ownerId: ALICE, updatedAt: Date.now() - i });
  });
  await app.file("package.json", "{}");
  for (let i = 0; i < 30; i++) await app.file(`part-${i}.tsx`, CODE);
  await app.file("App.tsx", CODE);
  for (let i = 0; i < 10; i++) {
    await app.message("user", `Change number ${i}: move the prices of the bread up a little`);
    await app.message("assistant", i === 9 ? LAST : `Done.\n\n- The prices are **higher** now\n- The list has \`${i + 3}\` rows\n\nTell me if it is too much.`);
  }
  const tab = await app.t.run(async (ctx) => (await ctx.db.query("files").collect()).find(({ name }) => name === "App.tsx")!._id);
  const view = SCENE === "code" ? "editor" : PROFILE === "phone" ? "chat" : "preview";
  await page.addInitScript(
    ({ key, session, scene, last }) => {
      localStorage.setItem(key, session);
      const seen = { ready: 0, editor: 0, clicked: 0, blocked: 0, lcp: 0 };
      Object.assign(window, { __perf: seen });
      const tasks: { end: number; over: number }[] = [];
      new PerformanceObserver((list) => {
        for (const { startTime, duration } of list.getEntries()) tasks.push({ end: startTime + duration, over: duration - 50 });
        seen.blocked = tasks.reduce((sum, { over }) => sum + over, 0);
      }).observe({ type: "longtask", buffered: true });
      new PerformanceObserver((list) => { seen.lcp = list.getEntries().at(-1)!.startTime; }).observe({ type: "largest-contentful-paint", buffered: true });
      addEventListener("pointerdown", (event) => { seen.clicked ||= event.timeStamp; }, true);
      const shown = (el: Element | null | undefined) => !!el && el.checkVisibility();
      // React keeps an element's handlers on it once the element answers to the keyboard.
      const alive = (el: Element | null) => shown(el) && Object.keys(el!).some((name) => name.startsWith("__reactProps$"));
      const editor = () => {
        const el = document.querySelector('[aria-label="Editor: App.tsx"]');
        return shown(el) && !!el!.textContent?.includes("Opening hours");
      };
      const ready = () => {
        if (scene === "dashboard") return alive(document.querySelector('textarea[aria-label="Describe what you want to build"]')) && shown(document.querySelector('a[href^="/projects/"]:not([href*="?"])'));
        if (scene === "code") return editor();
        return alive(document.querySelector('textarea[placeholder^="Describe a change"]')) && !!document.querySelector('[data-testid="chat-panel"]')?.textContent?.includes(last);
      };
      const look = () => {
        if (!seen.ready && ready()) seen.ready = performance.now();
        if (seen.clicked && !seen.editor && editor()) seen.editor = performance.now();
        requestAnimationFrame(look);
      };
      requestAnimationFrame(look);
    },
    { key: `codenaya:ide:${app.projectId}`, session: JSON.stringify({ view, openTabs: [tab], activeTabId: tab }), scene: SCENE, last: LAST },
  );
  const cdp = await context.newCDPSession(page);
  await cdp.send("Network.enable");
  const bytes = (profile.kbps * 1024) / 8;
  await cdp.send("Network.emulateNetworkConditions", { offline: false, latency: profile.latency, downloadThroughput: bytes, uploadThroughput: bytes });
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: profile.cpu });

  await page.goto(SCENE === "dashboard" ? "/" : `/projects/${app.projectId}`, { waitUntil: "commit" });
  type Seen = { ready: number; editor: number; clicked: number; blocked: number; lcp: number };
  const at = (key: keyof Seen) => page.waitForFunction((name) => (window as unknown as { __perf: Seen }).__perf[name], key, { timeout: 90_000 });
  try {
    await at("ready");
    if (SCENE.startsWith("click-code")) {
      // The newer version fetches the editor once the page has been quiet for a while.
      if (SCENE === "click-code-later") await page.waitForTimeout(PROFILE === "phone" ? 15_000 : 8_000);
      await page.getByRole("tab", { name: "Code", exact: true }).click();
      await at("editor");
    }
  } catch (error) {
    await page.screenshot({ path: path.join(OUT, `failed-${VERSION}-${ROUND}.png`) });
    throw error;
  }
  const result = await page.evaluate(() => {
    const { ready, editor, clicked, blocked, lcp } = (window as unknown as { __perf: Seen }).__perf;
    const until = performance.getEntriesByType("resource").filter((entry) => (entry as PerformanceResourceTiming).responseEnd <= ready) as PerformanceResourceTiming[];
    const css = until.filter(({ name }) => new URL(name).pathname.endsWith(".css"));
    const js = until.filter(({ name }) => new URL(name).pathname.endsWith(".js"));
    return {
      ready, blocked, lcp, fcp: performance.getEntriesByName("first-contentful-paint")[0]?.startTime ?? null,
      click: editor && clicked ? editor - clicked : null,
      requests: until.length, jsFiles: js.length, cssFiles: css.length, cssKiB: css.reduce((sum, { encodedBodySize }) => sum + encodedBodySize, 0) / 1024, jsKiB: js.reduce((sum, { encodedBodySize }) => sum + encodedBodySize, 0) / 1024,
    };
  });
  if (ROUND === "1") {
    await page.waitForTimeout(1500);
    await page.screenshot({ path: path.join(OUT, `${VERSION}.png`) });
  }
  await context.close();
  return result;
};

test(`${SCENE} on a ${PROFILE}, ${VERSION}`, async ({ browser }) => {
  // The first visit fills the server's and the test's own memory.
  await visit(browser);
  for (let i = 0; i < Number(VISITS); i++) {
    const row = JSON.stringify({ version: VERSION, scene: SCENE, profile: PROFILE, round: Number(ROUND), ...(await visit(browser)) });
    console.log(row);
    appendFileSync(path.join(OUT, "visits.jsonl"), `${row}\n`);
  }
});
