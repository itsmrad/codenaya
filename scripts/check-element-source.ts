import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { chromium, firefox, webkit } from "@playwright/test";

import { VITE_REACT_STARTER } from "../src/features/conversations/inngest/vite-starter";
import {
  injectPreviewBridge,
  PREVIEW_MESSAGE_SOURCE,
  PREVIEW_PROTOCOL_VERSION,
} from "../src/features/sandbox-preview/utils/preview-bridge";

/**
 * Whether the preview bridge still names the file a picked element was made in (#353).
 * It reads what development React keeps on each element, which React may change with
 * any version and which each browser writes in its own way: so the real starter, its
 * real dev server and three browsers.
 */
const APP_PORT = 4181;
const IDE_PORT = 4182;
const directory = mkdtempSync(join(tmpdir(), "codenaya-element-"));

const panel = (text: string) => `import { StarIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";

export function Panel() {
  return (
    <section>
      <p id="plain">${text}</p>
      <ul>{["one", "two"].map((name) => <li key={name} id={name}>{name}</li>)}</ul>
      <Button id="ui">Save</Button>
      <StarIcon id="icon" />
      <Tabs defaultValue="a"><TabsList><TabsTrigger id="library" value="a">A</TabsTrigger></TabsList></Tabs>
      <div id="html" dangerouslySetInnerHTML={{ __html: "<b id='inner'>Bold</b>" }} />
    </section>
  );
}
`;
const PANEL = "/src/components/Panel.tsx";
const APP = "/src/App.tsx";
const MAIN = "/src/main.tsx";
interface Sources {
  own: boolean;
  files: string[];
}
const EXPECTED: Record<string, Sources> = {
  plain: { own: true, files: [PANEL, APP, MAIN] },
  two: { own: true, files: [PANEL, APP, MAIN] },
  ui: { own: true, files: ["/src/components/ui/button.tsx", PANEL, APP] },
  icon: { own: false, files: [PANEL, APP, MAIN] },
  library: { own: false, files: ["/src/components/ui/tabs.tsx", PANEL, APP] },
  inner: { own: true, files: [PANEL, APP, MAIN] },
};
// Safari's stacks lack a component that returns the element straight away, so a file can be missing.
// Never a wrong one, and never "made in" for a file that only uses the element.
const EXPECTED_WEBKIT: Record<string, Sources> = {
  plain: { own: true, files: [PANEL, MAIN] },
  two: { own: true, files: [PANEL, MAIN] },
  ui: { own: false, files: [PANEL, MAIN] },
  icon: { own: false, files: [PANEL, MAIN] },
  library: { own: false, files: [PANEL, MAIN] },
  inner: { own: true, files: [PANEL, MAIN] },
};

const write = (path: string, content: string) => {
  const target = join(directory, path);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, content);
};

const ide = createServer((_request, response) => {
  response.setHeader("content-type", "text/html").end(`<!doctype html><title>IDE</title>
<iframe src="http://localhost:${APP_PORT}/" width="800" height="600"></iframe>
<script>window.picked = []; addEventListener("message", ({ data }) => { if (data.kind === "select:picked") picked.push(data.element.sources ?? null); });</script>`);
});

const problems: string[] = [];
let vite: ReturnType<typeof spawn> | undefined;
try {
  for (const { path, content } of VITE_REACT_STARTER) write(path, path === "index.html" ? injectPreviewBridge(content) : content);
  write("src/App.tsx", 'import { Panel } from "./components/Panel";\n\nexport default function App() {\n  return <Panel />;\n}\n');
  write("src/components/Panel.tsx", panel("First"));
  execFileSync("npm", ["install", "--no-audit", "--no-fund"], { cwd: directory, stdio: "inherit", timeout: 300_000 });
  vite = spawn(join(directory, "node_modules/.bin/vite"), ["--port", `${APP_PORT}`, "--strictPort"], { cwd: directory, stdio: "inherit" });
  await new Promise<void>((done) => ide.listen(IDE_PORT, done));
  for (let tries = 0; ; tries++) {
    if (await fetch(`http://localhost:${APP_PORT}/`).then(({ ok }) => ok, () => false)) break;
    assert.ok(tries < 120, "The dev server did not start");
    await new Promise((done) => setTimeout(done, 250));
  }

  for (const type of [chromium, webkit, firefox]) {
    const browser = await type.launch();
    try {
      write("src/components/Panel.tsx", panel("First"));
      const page = await browser.newPage();
      await page.goto(`http://localhost:${IDE_PORT}/`);
      const app = page.frameLocator("iframe");
      const check = async (id: string, when: string) => {
        const before = await page.evaluate(() => (window as unknown as { picked: unknown[] }).picked.length);
        await page.evaluate(
          (message) => document.querySelector("iframe")!.contentWindow!.postMessage(message, "*"),
          { source: PREVIEW_MESSAGE_SOURCE, version: PREVIEW_PROTOCOL_VERSION, kind: "select:on" },
        );
        // Dispatched, as a mark on top of the page or a moving element is not what this is about.
        await app.locator(`#${id}`).dispatchEvent("click");
        await page.waitForFunction((count) => (window as unknown as { picked: unknown[] }).picked.length > count, before, { timeout: 10_000 });
        const sources = await page.evaluate(() => (window as unknown as { picked: (Sources | null)[] }).picked.at(-1)!);
        const right = isDeepStrictEqual(sources, (type === webkit ? EXPECTED_WEBKIT : EXPECTED)[id]);
        console.log(`${right ? "ok " : "BAD"} ${type.name()} ${when} #${id}: ${JSON.stringify(sources)}`);
        if (!right) problems.push(`${type.name()} ${when} #${id}`);
      };
      await app.locator("#plain", { hasText: "First" }).waitFor({ timeout: 60_000 });
      for (const id of Object.keys(EXPECTED)) await check(id, "loaded");
      // A changed module comes from an address of its own.
      write("src/components/Panel.tsx", panel("Second"));
      await app.locator("#plain", { hasText: "Second" }).waitFor({ timeout: 30_000 });
      await check("plain", "edited");
    } catch (error) {
      console.error(type.name(), error);
      problems.push(`${type.name()}: ${error instanceof Error ? error.message.split("\n")[0] : error}`);
    } finally {
      await browser.close();
    }
  }
} finally {
  ide.close();
  if (vite && vite.exitCode === null) {
    const closed = new Promise((done) => vite!.once("exit", done));
    vite.kill();
    await closed;
  }
  rmSync(directory, { recursive: true, force: true });
}
assert.deepEqual(problems, [], "Elements whose file is wrong or missing");
