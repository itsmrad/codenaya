/**
 * Builds one invented person's app with Claude Code, from the system prompt and
 * request Codenaya sends for the first build of a Vite app, and takes pictures.
 * By hand only, on the login of the `claude` command, never with an API key:
 *   npm run bench:people -- before law-office [claude-sonnet-5-5]
 * Everything lands in ~/code/worktrees/people-bench/<label>/<person>/.
 * Not the same as a real run: Claude Code's own tools, one agent, no images,
 * no preview; the check runs on this machine.
 */
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, openSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { chromium, type Browser } from "playwright";

import { designKitNote, designKitSection, pickDesignKit } from "../../../src/features/conversations/design-kits";
import { CODING_AGENT_SYSTEM_PROMPT, STARTER_NOTES, envVarsPromptSection } from "../../../src/features/conversations/inngest/constants";
import { TODO_PROMPT } from "../../../src/features/conversations/inngest/tools/update-todos";
import { VITE_REACT_STARTER } from "../../../src/features/conversations/inngest/vite-starter";
import { PEOPLE, type Person } from "./people";

const [label, id, model = "claude-haiku-5-5"] = process.argv.slice(2);
const bench = join(homedir(), "code/worktrees/people-bench");
// People of your own, kept out of the repo.
const own = join(bench, "people.json");
const people: Person[] = [...PEOPLE, ...(existsSync(own) ? JSON.parse(readFileSync(own, "utf8")) : [])];
const person = people.find((one) => one.id === id);
if (!label || !/^[\w-]+$/.test(label) || !person) throw new Error(`Usage: bench:people -- <label> <person> [model]. People: ${people.map((one) => one.id).join(", ")}`);
const keys = Object.keys(process.env).filter((name) => /API_KEY|AUTH_TOKEN|ANTHROPIC_/.test(name));
if (keys.length) throw new Error(`Unset these first, the bench must not use a paid key: ${keys.join(", ")}`);
const free = Number(execFileSync("memory_pressure", ["-Q"], { encoding: "utf8" }).match(/free percentage: (\d+)/)?.[1]);
if (!(free >= 15)) throw new Error(`Only ${free} % of the memory is free; the bench wants 15 %.`);

// Called again for a finished person, it only checks the app and takes the pictures again.
const folder = join(bench, label, person.id);
const app = join(folder, "app");
const built = existsSync(join(folder, "answer.md"));
if (existsSync(folder) && !built) throw new Error(`${folder} holds an unfinished run. Take another label or move it away.`);
if (!built) for (const { path, content } of VITE_REACT_STARTER) {
  mkdirSync(dirname(join(app, path)), { recursive: true });
  writeFileSync(join(app, path), content);
}

// As process-message.ts puts it together for the first build of an empty Vite project without swarm, skills or integrations.
const kit = pickDesignKit(person.first, person.id);
const folders = VITE_REACT_STARTER.flatMap(({ path }) => path.split("/").slice(0, -1).map((_, at, parts) => `${parts.slice(0, at + 1).join("/")}/`));
const tree = [...new Set([...folders, ...VITE_REACT_STARTER.map(({ path }) => path)])].sort();
const system = [
  CODING_AGENT_SYSTEM_PROMPT,
  designKitSection(kit, person.id, person.first),
  envVarsPromptSection([], true),
  `\n\n## Project files\nEvery file and folder at the start of this run (folders end in "/"). Address files by these paths.\n${tree.join("\n")}`,
  STARTER_NOTES.vite.firstBuild,
  TODO_PROMPT,
  `\n\n## Tools in this run\nThe tools have other names here. writeFiles is Write (one file a call), editFile is Edit, readFiles is Read, listFiles is Glob, searchFiles is Grep. checkBuild is the Bash command \`../check\` and nothing else; it installs what package.json names. Every other tool named above does not exist here: do without it. The project's root is the current folder. Nobody can answer a question.`,
].join("");
const request = [person.first, STARTER_NOTES.vite.inPlace, designKitNote(kit, person.id)].filter(Boolean).join("\n\n");
if (!built) {
  writeFileSync(join(folder, "system.txt"), system);
  writeFileSync(join(folder, "request.txt"), person.first);
  writeFileSync(join(folder, "kit.txt"), kit ?? "");
  const here = import.meta.dirname;
  writeFileSync(join(folder, "check"), `#!/bin/sh\nexec node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --import "${join(here, "../register.mjs")}" "${join(here, "check.ts")}" "${folder}"\n`);
  chmodSync(join(folder, "check"), 0o755);

  console.log(`${person.id}: kit ${kit}, ${system.length + request.length} characters, ${model}`);
  const { PATH, HOME, USER, TMPDIR, LANG } = process.env;
  const log = openSync(join(folder, "run.jsonl"), "w");
  spawnSync("claude", [
    "-p", "--model", model, "--system-prompt-file", join(folder, "system.txt"), "--safe-mode", "--no-session-persistence",
    "--tools", "Read,Write,Edit,Glob,Grep,Bash", "--allowedTools", "Bash(../check)", "--permission-mode", "acceptEdits",
    "--output-format", "stream-json", "--verbose",
  ], { cwd: app, env: { PATH, HOME, USER, TMPDIR, LANG } as unknown as NodeJS.ProcessEnv, input: request, stdio: ["pipe", log, log], timeout: 25 * 60_000 });
}
const events = readFileSync(join(folder, "run.jsonl"), "utf8").split("\n").flatMap((line) => { try { return [JSON.parse(line)]; } catch { return []; } });
const last = events.findLast(({ type }) => type === "result");
if (!built) writeFileSync(join(folder, "answer.md"), last?.result ?? "No answer: the run was cut off.");

const check = spawnSync(join(folder, "check"), { encoding: "utf8" });
const facts: Record<string, unknown> = { kit: readFileSync(join(folder, "kit.txt"), "utf8"), model, minutes: Math.round((last?.duration_ms ?? 0) / 6000) / 10, turns: last?.num_turns, models: Object.keys(last?.modelUsage ?? {}), check: check.stdout.trim() };
if (check.status === 0) {
  const url = "http://localhost:3131";
  const server = spawn("node_modules/.bin/vite", ["preview", "--port", "3131", "--strictPort"], { cwd: app, stdio: "ignore" });
  const errors = new Set<string>();
  let browser: Browser | undefined;
  try {
    // The Chrome of this machine, so that no browser has to match the repo's Playwright.
    browser = await chromium.launch({ channel: "chrome" });
    let paths = ["/"];
    for (const width of [1440, 390]) for (const colorScheme of ["light", "dark"] as const) {
      const context = await browser.newContext({ viewport: { width, height: width === 390 ? 844 : 900 }, colorScheme });
      const page = await context.newPage();
      page.on("pageerror", ({ message }) => errors.add(message));
      for (let tries = 0; ; tries++) {
        try { await page.goto(url); break; } catch (error) { if (tries === 20) throw error; await page.waitForTimeout(500); }
      }
      if (paths.length === 1) {
        await page.waitForTimeout(1500);
        const linked = await page.locator('a[href^="/"]').evaluateAll((links) => links.map((link) => link.getAttribute("href")!.split(/[?#]/)[0]));
        const routes = [...readFileSync(join(app, "src/App.tsx"), "utf8").matchAll(/\bpath="([^":*]+)"/g)].map(([, path]) => `/${path.replace(/^\//, "")}`);
        paths = [...new Set(["/", ...linked, ...routes])].slice(0, 7);
      }
      for (const path of paths) {
        await page.goto(url + path);
        await page.waitForTimeout(1500);
        const name = `${path === "/" ? "first" : path.slice(1).replaceAll("/", "-")}-${width}-${colorScheme}`;
        await page.screenshot({ path: join(folder, `${name}.png`) });
        await page.screenshot({ path: join(folder, `${name}-whole.png`), fullPage: true });
      }
      await context.close();
    }
    facts.pages = paths;
  } finally {
    await browser?.close();
    server.kill();
  }
  facts.errors = [...errors];
}
writeFileSync(join(folder, "facts.json"), JSON.stringify(facts, null, 2));
rmSync(join(app, "node_modules"), { recursive: true, force: true });
console.log(JSON.stringify(facts, null, 2));
