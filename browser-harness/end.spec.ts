import { expect, test } from "./harness";

test("a long chat opens at its end", async ({ app }) => {
  const { page } = app;
  for (let i = 0; i < 20; i++) {
    await app.message("user", `Request ${i} about the bread`);
    await app.message("assistant", `Answer ${i}. ${"More words about it. ".repeat(20)}`);
  }
  await page.addInitScript(() => {
    const log: string[] = [];
    (window as unknown as { __log: string[] }).__log = log;
    const say = (text: string) => log.push(`${Math.round(performance.now())} ${text}`);
    const own = Object.getOwnPropertyDescriptor(Element.prototype, "scrollTop")!;
    const size = (node: Element) => `${own.get!.call(node)} of ${node.scrollHeight}-${node.clientHeight}`;
    Object.defineProperty(Element.prototype, "scrollTop", {
      ...own,
      set(value: number) {
        if (this.closest("[role=log]")) say(`set ${value}, was ${size(this)}`);
        own.set!.call(this, value);
      },
    });
    document.addEventListener("scroll", (event) => {
      const node = event.target as Element;
      if (node instanceof Element && node.closest("[role=log]")) say(`scroll ${size(node)}`);
    }, true);
    for (const name of ["click", "focusin", "resize"]) addEventListener(name, (event) => say(`${name} ${(event.target as Element).tagName ?? "window"}`), true);
  });
  await app.open();
  const over = () => page.locator("[data-message-id]").last().evaluate((node) => {
    const box = node.closest("[role=log]")!.getBoundingClientRect();
    return node.getBoundingClientRect().bottom - box.bottom;
  });
  try {
    await expect.poll(over, { timeout: 8_000 }).toBeLessThan(0);
  } catch (error) {
    const log = await page.evaluate(() => (window as unknown as { __log: string[] }).__log);
    console.log(`STUCK ${test.info().project.name}\n${log.slice(0, 60).map((line) => `LOG ${line}`).join("\n")}\nLOG ... ${log.length}`);
    throw error;
  }
});
