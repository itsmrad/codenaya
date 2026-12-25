/**
 * Builds one invented person's app with Claude Code, from the system prompt and
 * request Codenaya sends for the first build of a Vite app, takes pictures,
 * then sends the first follow-up message and takes them again ("then-…").
 * By hand only, on the login of the `claude` command, never with an API key:
 *   npm run bench:people -- before law-office [claude-sonnet-5-5]
 * Everything lands in ~/code/worktrees/people-bench/<label>/<person>/.
 * Not the same as a real run: Claude Code's own tools, one agent, no images,
 * no preview; the check runs on this machine.
 */
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, openSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, relative } from "node:path";
import { chromium, type Browser } from "playwright";

import { designKitNote, designKitSection } from "../../../src/features/conversations/design-kits";
import { parseStyle, worldsFor } from "../../../src/features/conversations/design-kits/style";
import { CODING_AGENT_SYSTEM_PROMPT, STARTER_NOTES, envVarsPromptSection } from "../../../src/features/conversations/inngest/constants";
import { MAX_READING_REQUEST, STARTING_WORLDS, parseReading, readingPrompt, readingSection } from "../../../src/features/conversations/reading";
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

// The words as in process-message.ts, for an empty Vite project without swarm, skills or integrations.
const TOOLS = `\n\n## Tools in this run\nThe tools have other names here. writeFiles is Write (one file a call), editFile is Edit, readFiles is Read, listFiles is Glob, searchFiles is Grep. checkBuild is the Bash command \`../check\` and nothing else; it installs what package.json names. Every other tool named above does not exist here: do without it. The project's root is the current folder. Nobody can answer a question.`;
const projectTree = () => {
  const paths = (readdirSync(app, { recursive: true, withFileTypes: true }))
    .map((entry) => relative(app, join(entry.parentPath, entry.name)) + (entry.isDirectory() ? "/" : ""))
    .filter((path) => !/^(?:node_modules|dist)\//.test(path) && path !== "package-lock.json");
  return `\n\n## Project files\nEvery file and folder at the start of this run (folders end in "/"). Address files by these paths.\n${paths.sort().join("\n")}`;
};
const { PATH, HOME, USER, TMPDIR, LANG } = process.env;
/** One `claude -p` on this machine's login. Returns its last event. */
const claude = (name: string, system: string, input: string, tools: string[]) => {
  writeFileSync(join(folder, `${name}-system.txt`), system);
  writeFileSync(join(folder, `${name}-input.txt`), input);
  const log = openSync(join(folder, `${name}.jsonl`), "w");
  spawnSync("claude", [
    "-p", "--model", model, "--system-prompt-file", join(folder, `${name}-system.txt`), "--safe-mode", "--no-session-persistence",
    ...tools, "--output-format", "stream-json", "--verbose",
  ], { cwd: app, env: { PATH, HOME, USER, TMPDIR, LANG } as unknown as NodeJS.ProcessEnv, input, stdio: ["pipe", log, log], timeout: 25 * 60_000 });
  const events = readFileSync(join(folder, `${name}.jsonl`), "utf8").split("\n").flatMap((line) => { try { return [JSON.parse(line)]; } catch { return []; } });
  const last = events.findLast(({ type }) => type === "result");
  return { answer: (last?.result ?? "") as string, minutes: Math.round((last?.duration_ms ?? 0) / 6000) / 10, turns: last?.num_turns as number | undefined, models: Object.keys(last?.modelUsage ?? {}) };
};
const BUILDER = ["--tools", "Read,Write,Edit,Glob,Grep,Bash", "--allowedTools", "Bash(../check)", "--permission-mode", "acceptEdits"];

/** Builds the app as it is now and takes pictures of its pages, each name starting with `prefix`. */
const pictures = async (prefix: string) => {
  const check = spawnSync(join(folder, "check"), { encoding: "utf8" });
  const seen = { check: check.stdout.trim(), pages: ["/"], errors: [] as string[] };
  if (check.status !== 0) return seen;
  const url = "http://localhost:3131";
  const server = spawn("node_modules/.bin/vite", ["preview", "--port", "3131", "--strictPort"], { cwd: app, stdio: "ignore" });
  const errors = new Set<string>();
  let browser: Browser | undefined;
  try {
    // The Chrome of this machine, so that no browser has to match the repo's Playwright.
    browser = await chromium.launch({ channel: "chrome" });
    for (const width of [1440, 390]) for (const colorScheme of ["light", "dark"] as const) {
      const context = await browser.newContext({ viewport: { width, height: width === 390 ? 844 : 900 }, colorScheme });
      const page = await context.newPage();
      page.on("pageerror", ({ message }) => errors.add(message));
      // An error boundary catches a page that crashes; React then only logs it.
      page.on("console", (message) => { if (message.type() === "error") errors.add(message.text().slice(0, 300)); });
      for (let tries = 0; ; tries++) {
        try { await page.goto(url); break; } catch (error) { if (tries === 20) throw error; await page.waitForTimeout(500); }
      }
      if (seen.pages.length === 1) {
        await page.waitForTimeout(1500);
        const linked = await page.locator('a[href^="/"]').evaluateAll((links) => links.map((link) => link.getAttribute("href")!.split(/[?#]/)[0]));
        const routes = [...readFileSync(join(app, "src/App.tsx"), "utf8").matchAll(/\bpath="([^":*]+)"/g)].map(([, path]) => `/${path.replace(/^\//, "")}`);
        seen.pages = [...new Set(["/", ...linked, ...routes])].slice(0, 7);
      }
      for (const path of seen.pages) {
        await page.goto(url + path);
        await page.waitForTimeout(1500);
        const name = `${prefix}${path === "/" ? "first" : path.slice(1).replaceAll("/", "-")}-${width}-${colorScheme}`;
        await page.screenshot({ path: join(folder, `${name}.png`) });
        await page.screenshot({ path: join(folder, `${name}-whole.png`), fullPage: true });
      }
      await context.close();
    }
  } finally {
    await browser?.close();
    server.kill();
  }
  return { ...seen, errors: [...errors] };
};

if (built) {
  console.log(JSON.stringify(await pictures(existsSync(join(folder, "then.md")) ? "then-" : ""), null, 2));
} else {
  const { first, followUps: [followUp] } = person;
  const worlds = worldsFor(first, person.id, [], STARTING_WORLDS);
  const read = claude("reading", readingPrompt(worlds), first.slice(0, MAX_READING_REQUEST), ["--tools", ""]);
  const reading = parseReading(read.answer, worlds);
  const style = reading?.style ?? parseStyle({}, worlds);
  const asked = reading ? (reading.coloursAsked && reading.style?.colours) || null : undefined;
  const kit = style?.kit ?? null;
  writeFileSync(join(folder, "request.txt"), first);
  writeFileSync(join(folder, "kit.txt"), kit ?? "");
  const here = import.meta.dirname;
  writeFileSync(join(folder, "check"), `#!/bin/sh\nexec node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --import "${join(here, "../register.mjs")}" "${join(here, "check.ts")}" "${folder}"\n`);
  chmodSync(join(folder, "check"), 0o755);

  const system = [
    CODING_AGENT_SYSTEM_PROMPT,
    designKitSection(style, person.id, first, asked),
    readingSection(reading, kit !== null),
    envVarsPromptSection([], true),
    projectTree(),
    STARTER_NOTES.vite.firstBuild,
    TODO_PROMPT,
    TOOLS,
  ].join("");
  const request = [first, STARTER_NOTES.vite.inPlace, designKitNote(style, person.id, first, asked)].filter(Boolean).join("\n\n");
  console.log(`${person.id}: kit ${kit}, ${system.length + request.length} characters, ${model}`);
  const build = claude("build", system, request, BUILDER);
  writeFileSync(join(folder, "answer.md"), build.answer || "No answer: the run was cut off.");
  const facts: Record<string, unknown> = { model, reading, style, kit, build: { ...build, answer: undefined, ...(await pictures("")) } };

  // The app exists now: no reading, no kit and no first-build note, and the talk so far goes along.
  cpSync(join(app, "src"), join(folder, "src-before-follow-up"), { recursive: true });
  rmSync(join(folder, "design-checked"), { force: true });
  writeFileSync(join(folder, "request.txt"), `${first}\n${followUp}`);
  const then = claude("then", [CODING_AGENT_SYSTEM_PROMPT, envVarsPromptSection([], true), projectTree(), TODO_PROMPT, TOOLS].join(""),
    `Our conversation so far:\n\nI wrote: ${first}\n\nYou answered: ${build.answer}\n\nMy new message:\n${followUp}`, BUILDER);
  writeFileSync(join(folder, "then.md"), then.answer || "No answer: the run was cut off.");
  facts.then = { ...then, answer: undefined, ...(await pictures("then-")) };
  writeFileSync(join(folder, "facts.json"), JSON.stringify(facts, null, 2));
  console.log(JSON.stringify(facts, null, 2));
}
rmSync(join(app, "node_modules"), { recursive: true, force: true });
