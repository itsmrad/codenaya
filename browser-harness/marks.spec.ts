import sharp from "sharp";

import { type App, expect, test } from "./harness";

// Many screenshots each.
test.describe.configure({ timeout: 240_000 });

const LONG = "Change the `OpeningHours` part of the **footer on every page** so that it wraps at the right words and nothing moves, also with a much longer line than the box can hold, `like this one` and **that one here**.";
const TEXTS: Record<string, string> = {
  short: "- Make `App` **bigger**",
  long: `${LONG} ${LONG}`,
  list: "Please:\n- one `a`\n  * two **b**\n3. three\n4) four\n\n",
  many: Array.from({ length: 30 }, (_, i) => `- line ${i} with \`code ${i}\` and **bold ${i}** and more words so that some of the lines wrap at 390 px`).join("\n"),
  tabs: "```\n\tif (a) {\n\t\treturn `b`;\n\t}\n```\n-\tone\ttwo **three**\tfour",
  emoji: "- 🥐 Fresh `croissant 🥖` from **7 👩‍🍳 to 18** 🇮🇳 every day 🎉 `x` and one more long line with 👨‍👩‍👧‍👦 in it **bold** `code`",
  scripts: "- नमस्ते `दुनिया` **मोटा** العربية `رمز` 日本語の文章はどこでも折り返す **太字** ありがとうございます `コード` もう一度",
  word: `- \`${"averylongwordwithoutaspace".repeat(6)}\` **${"b".repeat(90)}** end`,
  spaces: `- a${" ".repeat(90)}\`b\`${" ".repeat(40)}**c** d   `,
  ligatures: "- `fi ffi fl` **AVATAR To Wa** office `!= => ===` **fi**",
};

const pixels = async (png: Buffer) => sharp(png).greyscale().raw().toBuffer({ resolveWithObject: true });

/** How many of the letters' pixels are elsewhere in the layer than in the box itself. */
const compare = async (app: App) => {
  const { page, box } = app;
  const paint = (css: string) => page.evaluate((text) => {
    const style = document.getElementById("probe") ?? document.head.appendChild(Object.assign(document.createElement("style"), { id: "probe" }));
    style.textContent = `
      [data-testid=composer-text-marks], textarea { background: none !important; caret-color: transparent !important; }
      [data-testid=composer-text-marks] * { left: 0 !important; }
      ::highlight(composer-code) { background-color: transparent !important; }
      ::highlight(composer-bold) { color: #888 !important; }
      form * { transition: none !important; border-color: transparent !important; }
      ${text}`;
  }, css);
  const area = (await box.boundingBox())!;
  const clip = { x: Math.ceil(area.x), y: Math.ceil(area.y), width: Math.floor(area.width) - 1, height: Math.floor(area.height) - 1 };
  const shoot = async (css: string) => {
    await paint(css);
    return pixels(await page.screenshot({ clip, animations: "disabled" }));
  };
  const own = await shoot("textarea { color: #888 !important; } [data-testid=composer-text-marks] { visibility: hidden !important; }");
  const layer = "textarea { color: transparent !important; } [data-testid=composer-text-marks] { color: #888 !important; }";
  const marks = await shoot(layer);
  const moved = await shoot(`${layer} [data-testid=composer-text-marks] { margin-left: 1px; margin-right: -1px; }`);
  const none = await shoot("textarea { color: transparent !important; } [data-testid=composer-text-marks] { visibility: hidden !important; }");
  await paint("");
  await page.evaluate(() => document.getElementById("probe")!.remove());
  const differing = (a: Buffer, b: Buffer) => a.reduce((sum, value, i) => sum + (Math.abs(value - b[i]) > 24 ? 1 : 0), 0);
  const ink = differing(own.data, none.data);
  // The shift, in pixels of the screen, at which the two pictures are most alike.
  const { width, height } = own.info;
  let best = { x: 0, y: 0, differs: Infinity };
  for (const [x, y] of [[0, 0], [0, 1], [0, -1], [1, 0], [-1, 0], [1, 1], [-1, -1], [1, -1], [-1, 1]]) {
    let differs = 0;
    for (let row = 2; row < height - 2; row++) for (let column = 2; column < width - 2; column++) {
      if (Math.abs(own.data[row * width + column] - marks.data[(row + y) * width + column + x]) > 24) differs++;
    }
    if (differs < best.differs) best = { x, y, differs };
  }
  return { ink, best, off: differing(own.data, marks.data) / ink, control: differing(own.data, moved.data) / ink };
};

const exact = async (app: App, name: string) => {
  const layer = app.page.getByTestId("composer-text-marks");
  // After an undo there may be nothing left to mark.
  if (!(await layer.count())) return;
  for (const place of ["top", "middle", "end"] as const) {
    const scrolls = await app.box.evaluate((box, to) => {
      const room = box.scrollHeight - box.clientHeight;
      box.scrollTop = to === "top" ? 0 : to === "end" ? room : Math.round(room / 2);
      return room > 0;
    }, place);
    await app.page.waitForTimeout(50);
    const heights = await layer.evaluate((node) => {
      const box = document.querySelector("textarea")!;
      return { layer: node.firstElementChild!.scrollHeight, box: box.scrollHeight, bar: box.offsetWidth - box.clientWidth };
    });
    const { ink, off, control, best } = await compare(app);
    console.log(`MARKS ${test.info().project.name} | ${test.info().title} | ${name} ${place} | ink ${ink} off ${(off * 100).toFixed(2)}% (1 px gives ${(control * 100).toFixed(0)}%) ${JSON.stringify({ ...heights, best })}`);
    expect.soft(ink, name).toBeGreaterThan(50);
    expect.soft(control, `${name}: a shift of 1 px must show`).toBeGreaterThan(0.2);
    expect.soft(off, `${name} at the ${place}`).toBeLessThan(0.01);
    if (!scrolls) break;
  }
};

const all = async (app: App) => {
  await app.open();
  for (const [name, text] of Object.entries(TEXTS)) {
    await app.box.fill(text);
    await expect(app.page.getByTestId("composer-text-marks")).toBeAttached();
    await exact(app, name);
    await app.shot(`marks-${name}`);
  }
};

test("every letter of the layer is on the box's own", ({ app }) => all(app));

/** Compares the box with and without its marks: they are where code and bold are, and nowhere else. */
const onlyMarks = async (app: App, name: string) => {
  const { page, box } = app;
  await page.waitForTimeout(200);
  const area = (await box.boundingBox())!;
  const clip = { x: Math.ceil(area.x), y: Math.ceil(area.y), width: Math.floor(area.width) - 1, height: Math.floor(area.height) - 1 };
  const shoot = async () => pixels(await page.screenshot({ clip, animations: "disabled", style: "textarea { caret-color: transparent !important; }" }));
  const shown = await shoot();
  const marked = await page.evaluate(() => {
    const rects = (key: string) => [...(CSS.highlights.get(key) ?? [])].flatMap((range) =>
      [...(range as Range).getClientRects()].map(({ left, top, right, bottom }) => ({ left, top, right, bottom })));
    const found = { code: rects("composer-code"), bold: rects("composer-bold") };
    CSS.highlights.clear();
    return found;
  });
  const plain = await shoot();
  // WebKit's pictures have two pixels for each one of the page.
  const scale = shown.info.width / clip.width;
  // WebKit shades the whole height of a line, not only the text's own: up to the next line's letters, never on them.
  const line = await box.evaluate((node) => parseFloat(getComputedStyle(node).lineHeight));
  const lineText = Math.max(0, ...[...marked.code, ...marked.bold].map(({ top, bottom }) => bottom - top));
  let [up, down, side] = [0, 0, 0];
  let outside = 0;
  let code = 0;
  let codeArea = 0;
  shown.data.forEach((value, i) => {
    const x = clip.x + (i % shown.info.width) / scale;
    const y = clip.y + Math.floor(i / shown.info.width) / scale;
    const within = (rects: typeof marked.code, side: number, above = side) =>
      rects.some((r) => x >= r.left - side && x <= r.right + side && y >= r.top - above && y <= r.bottom + above);
    const differs = Math.abs(value - plain.data[i]) > 1;
    if (differs && !within([...marked.code, ...marked.bold], 4, Math.max(4, line - lineText))) outside++;
    if (differs) {
      const over = [...marked.code, ...marked.bold].map((r) => ({ u: Math.max(0, r.top - y), d: Math.max(0, y - r.bottom), s: Math.max(0, r.left - x, x - r.right) }))
        .sort((a, b) => a.u + a.d + a.s - b.u - b.d - b.s)[0];
      if (over) { up = Math.max(up, over.u); down = Math.max(down, over.d); side = Math.max(side, over.s); }
    }
    if (within(marked.code, -1)) {
      codeArea++;
      if (differs) code++;
    }
  });
  console.log(`ONLY ${test.info().project.name} | ${name} | outside ${outside}, line ${line} text ${lineText} up ${up} down ${down} side ${side}, code ${code} of ${codeArea}`);
  // The edge of a letter may differ by a few pixels. A word marked by mistake is hundreds.
  expect.soft(outside, `${name}: marked where nothing is to mark`).toBeLessThan(20);
  if (codeArea) expect.soft(code / codeArea, `${name}: code is shaded`).toBeGreaterThan(0.6);
};

test("only code and bold are marked", async ({ app }) => {
  await app.open();
  for (const [name, text] of Object.entries(TEXTS)) {
    await app.box.fill(text);
    await expect(app.page.getByTestId("composer-text-marks")).toBeAttached();
    await onlyMarks(app, name);
  }
});

test("the marks stay right after changes around them", async ({ app }) => {
  const { page, box } = app;
  const size = page.viewportSize()!;
  const dark = () => page.evaluate(() => void document.documentElement.classList.toggle("dark"));
  const changes: Record<string, () => Promise<unknown>> = {
    scrolled: () => box.evaluate((node) => { node.scrollTop = 100; }),
    blurred: () => box.blur(),
    narrower: () => page.setViewportSize({ width: size.width - 30, height: size.height }),
    "wide again": () => page.setViewportSize(size),
    "other theme": dark,
    "first theme": dark,
    typed: () => page.keyboard.type("x"),
  };
  await app.open();
  for (const [name, change] of Object.entries(changes)) {
    // Written anew, so each change meets fresh marks.
    await box.fill("");
    await box.fill(TEXTS.many);
    await change();
    await onlyMarks(app, name);
  }
});

test.describe("zoomed to 125%", () => {
  test.use({ deviceScaleFactor: 1.25 });
  test("the same", ({ app }) => all(app));
});

test("the same with a larger font size", async ({ app }) => {
  await app.page.addInitScript(() => document.addEventListener("DOMContentLoaded", () => {
    document.documentElement.style.fontSize = "20px";
  }));
  await all(app);
});

test("typing, undo, selection, the menus, height and placeholder", async ({ app }) => {
  const { page, box } = app;
  await app.file("Header.tsx", "export {}");
  await app.file("Hero.tsx", "export {}");
  await app.skill("review", "Looks for mistakes");
  await app.open();
  await app.shot("box-empty");
  const empty = (await box.boundingBox())!.height;
  await box.click();
  await page.keyboard.type("- Make `App` **bigger**");
  await expect(box).toHaveValue("- Make `App` **bigger**");
  await page.keyboard.press("Shift+Enter");
  await page.keyboard.type("- two");
  await page.keyboard.press("Shift+Enter");
  await page.keyboard.type("- three");
  await expect(box).toHaveValue("- Make `App` **bigger**\n- two\n- three");
  await exact(app, "typed");
  expect((await box.boundingBox())!.height).toBeGreaterThan(empty);

  await page.keyboard.press("ControlOrMeta+z");
  await expect(box).not.toHaveValue("- Make `App` **bigger**\n- two\n- three");
  await exact(app, "undone");

  await box.fill("- Make `App` **bigger**");
  await page.keyboard.press("ControlOrMeta+a");
  expect(await box.evaluate((node: HTMLTextAreaElement) => node.selectionEnd - node.selectionStart)).toBe(23);
  await app.shot("box-selected");
  await page.keyboard.type("/");
  await expect(page.getByRole("listbox")).toBeVisible();
  await app.shot("menu-slash");
  await page.keyboard.press("Escape");
  await box.fill("");
  await expect(page.getByTestId("composer-text-marks")).toHaveCount(0);
  await page.keyboard.type("- `x` in @he");
  await expect(page.getByRole("option")).toHaveCount(2);
  await app.shot("menu-files");
  await page.keyboard.press("Enter");
  await expect(box).toHaveValue(/^- `x` in @He(ader|ro)\.tsx $/);
  await exact(app, "after a menu");
  await box.fill("");
  expect((await box.boundingBox())!.height).toBe(empty);
  await expect(box).toHaveAttribute("placeholder", /Describe/);
});
