import path from "node:path";

import { expect, test } from "./harness";

const TRIES = 1;

for (const pace of ["fast", "person", "wheel"] as const) {
  test(`category ${pace}`, async ({ app }) => {
    test.setTimeout(150_000);
    const { page, t } = app;
    await page.addInitScript(() => {
      const log: string[] = [];
      (window as unknown as { __log: string[] }).__log = log;
      const where = () => {
        const top = (query: string, has = "") => {
          const node = [...document.querySelectorAll(query)].find((one) => one.textContent!.includes(has));
          return node ? node.getBoundingClientRect().top.toFixed(0) : "-";
        };
        return `[box ${top("#publish-category")} list ${top("[role=listbox]")} Blog ${top("[role=option]", "Blog")}]`;
      };
      const say = (text: string) => log.push(`${performance.now().toFixed(1)} ${text} ${where()}`);
      addEventListener("scroll", (event) => say(`scroll ${(event.target as Element).nodeName}`), true);
      addEventListener("resize", () => say("resize"));
      const add = document.addEventListener.bind(document);
      const name = (event: Event) => {
        const node = event.target as Element;
        return `${node.closest?.("[role=option],[role=combobox]")?.textContent ?? node.nodeName} ${Math.round((event as PointerEvent).pageX)},${Math.round((event as PointerEvent).pageY)}`;
      };
      for (const type of ["pointerdown", "pointerup", "pointermove"]) {
        addEventListener(type, (event) => say(`${type} ${name(event)}`), true);
        addEventListener(type, (event) => { if (type === "pointerup") say(`  after pointerup: ignored ${event.defaultPrevented}`); });
      }
      document.addEventListener = ((type: string, listener: EventListener, options?: AddEventListenerOptions) => {
        if (type === "pointerup" && typeof options === "object" && options.once) say("  list listens for its first pointerup");
        add(type, listener, options);
      }) as typeof document.addEventListener;
    });
    await app.file("page.tsx", "export default function Page() { return null }");
    await page.route("**/api/storage/upload**", async (route) => {
      const headers = { "access-control-allow-origin": "*", "access-control-allow-headers": "*" };
      if (route.request().method() === "OPTIONS") return route.fulfill({ headers });
      const storageId = await t.run((ctx) => ctx.storage.store(new Blob(["x"], { type: "image/png" })));
      return route.fulfill({ headers, json: { storageId } });
    });
    await app.open();
    await page.getByRole("button", { name: "Publish", exact: true }).click();
    const dialog = page.getByRole("dialog");
    // The walk's own steps up to here.
    await expect(dialog.getByLabel("Title")).toBeVisible();
    await app.look("publish");
    const chooser = page.waitForEvent("filechooser");
    await dialog.getByLabel("Description").focus();
    await page.keyboard.press("Tab");
    await expect(dialog.locator("input[type=file]")).toBeFocused();
    await app.look("publish-upload-focus");
    await page.keyboard.press("Space");
    await (await chooser).setFiles(path.join(__dirname, "../public/og.png"));
    await expect(dialog.getByText("Uploaded")).toBeVisible();
    const box = page.getByLabel("Category");
    const list = page.getByRole("listbox");
    const middle = async (locator: typeof box) => {
      const { x, y, width, height } = (await locator.boundingBox())!;
      return [x + width / 2, y + height / 2] as const;
    };
    const press = async (hold: number) => {
      await page.mouse.down();
      await page.waitForTimeout(hold);
      await page.mouse.up();
    };
    for (let i = 0; i < TRIES; i++) {
      const wanted = i % 2 ? "Game" : "Blog";
      const before = await box.textContent();
      await page.evaluate(() => { (window as unknown as { __log: string[] }).__log.length = 0; });
      const item = page.getByRole("option", { name: wanted });
      let expected: string | null = wanted;
      if (pace === "fast") {
        await box.click();
        await item.click();
      } else {
        const quick = (pace as string) === "quick";
        await page.mouse.move(...(await middle(box)), { steps: quick ? 3 : 10 });
        await press(quick ? 50 : 90);
        await page.waitForTimeout(quick ? 100 : 300);
        if (pace === "wheel") {
          const [x, y] = await middle(list);
          await page.mouse.move(x, y, { steps: 10 });
          for (let turn = 0; turn < 3; turn++) {
            await page.mouse.wheel(0, 60);
            await page.waitForTimeout(40);
          }
          await page.waitForTimeout(200);
        }
        if ((pace as string) === "still") {
          // Whatever lies under the pointer, which has not moved.
          const [x, y] = await middle(box);
          expected = await page.evaluate(([left, top]) => document.elementFromPoint(left, top)?.closest("[role=option]")?.textContent ?? null, [x, y] as const);
        } else {
          await page.mouse.move(...(await middle(item)), { steps: quick ? 4 : 15 });
          if (!quick) await page.waitForTimeout(80);
        }
        await press(quick ? 50 : 90);
      }
      const closed = await expect(list).toHaveCount(0, { timeout: 1_500 }).then(() => true, () => false);
      const value = await box.textContent();
      const ok = closed && value === expected;
      let second = "";
      if (!closed) {
        await ((pace as string) === "still" ? press(90) : item.click());
        second = await expect(list).toHaveCount(0, { timeout: 1_500 }).then(() => "closed", () => "still open");
        second += `, value ${await box.textContent()}`;
      }
      console.log(`TRY ${test.info().project.name} ${pace} ${i ? "later" : "first"} ${ok ? "ok" : `FAIL closed=${closed} value ${before} > ${value}, wanted ${expected}; second click: ${second}`}`);
      if (!ok) {
        const log = await page.evaluate(() => (window as unknown as { __log: string[] }).__log);
        console.log(log.filter((line, at) => !line.includes("pointermove") || !log[at + 1]?.includes("pointermove")).slice(0, 24).map((line) => `EV ${line}`).join("\n"));
        if (await list.count()) await page.keyboard.press("Escape");
      }
    }
  });
}
