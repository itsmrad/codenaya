import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { chromium } from "@playwright/test";
import sharp from "sharp";

import { getTemplateSeedFiles } from "../src/features/templates/seed-files";
import { readTemplateSource } from "../src/features/templates/server/template-source";
import { STARTER_TEMPLATES } from "../src/features/templates/templates";

/**
 * Type-checks and builds every template as its project gets it: the starter with the
 * template's files over it (#362). They share one install, which is why their packages
 * must be the starter's: a template with its own would also start slower.
 *
 * `--pictures <folder>` also takes the pictures for `public/templates` from the builds.
 */
const pictures = process.argv[2] === "--pictures" ? resolve(process.argv[3]) : undefined;
const directory = mkdtempSync(join(tmpdir(), "codenaya-templates-"));
const run = (command: string, args: string[], timeout = 60_000) =>
  execFileSync(command, args, { cwd: directory, stdio: "inherit", timeout });
const bin = (name: string) => join(directory, "node_modules/.bin", name);

const PORT = 4179;
const SIZES = { wide: { width: 1280, height: 800 }, phone: { width: 390, height: 844 } };

const takePictures = async (folder: string) => {
  mkdirSync(folder, { recursive: true });
  const browser = await chromium.launch();
  try {
    for (const { id } of STARTER_TEMPLATES) {
      const server = spawn(bin("vite"), ["preview", "--outDir", `builds/${id}`, "--port", `${PORT}`, "--strictPort"], { cwd: directory, stdio: "inherit" });
      const closed = new Promise((done) => server.once("exit", done));
      try {
        for (const [size, viewport] of Object.entries(SIZES)) {
          const page = await browser.newPage({ viewport, reducedMotion: "reduce" });
          // The server may still be starting.
          for (let tries = 0; ; tries++) {
            try {
              await page.goto(`http://localhost:${PORT}/`, { waitUntil: "networkidle" });
              break;
            } catch (error) {
              if (tries === 20) throw error;
              await new Promise((done) => setTimeout(done, 250));
            }
          }
          assert.ok(await page.locator("#root > *").count(), `${id} shows nothing`);
          await page.evaluate(() => document.fonts.ready);
          await sharp(await page.screenshot()).webp({ quality: 70 }).toFile(join(folder, `${id}-${size}.webp`));
          await page.close();
        }
      } finally {
        server.kill();
        await closed;
      }
    }
  } finally {
    await browser.close();
  }
};

const failed: string[] = [];
let installed: string | undefined;
try {
  for (const template of STARTER_TEMPLATES) {
    console.log(`\n${template.id}`);
    const files = getTemplateSeedFiles(template, await readTemplateSource(template.id));
    // Nothing of the template before may stand in for a file this one lacks.
    rmSync(join(directory, "src"), { recursive: true, force: true });
    for (const { path, content } of files) {
      const target = join(directory, path);
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, content);
    }

    const { name, ...packages } = JSON.parse(files.find(({ path }) => path === "package.json")!.content);
    assert.equal(name, template.id);
    if (!installed) {
      run("npm", ["install", "--no-audit", "--no-fund"], 300_000);
      installed = JSON.stringify(packages);
    }
    assert.equal(JSON.stringify(packages), installed, `${template.id}: its package.json differs from the starter's`);

    try {
      run(bin("tsc"), ["--noEmit", "-p", "tsconfig.app.json"]);
      run(bin("vite"), ["build", "--outDir", `builds/${template.id}`]);
    } catch {
      // The tool has printed why; the others are still checked.
      failed.push(template.id);
    }
  }
  if (pictures && failed.length === 0) await takePictures(pictures);
} finally {
  rmSync(directory, { recursive: true, force: true });
}
assert.deepEqual(failed, [], "These templates don't build");
