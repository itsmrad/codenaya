import { expect, test, type Page } from "@playwright/test";

import { collectConsoleErrors } from "./console-errors";

const VIEWPORTS = [
  { name: "mobile", width: 375, height: 812 },
  { name: "tablet", width: 768, height: 1024 },
  { name: "desktop", width: 1440, height: 900 },
] as const;

test.describe("landing page", () => {
  for (const viewport of VIEWPORTS) {
    test(`renders without errors or overflow on ${viewport.name} (${viewport.width}px)`, async ({ page }) => {
      await page.setViewportSize(viewport);
      const errors = collectConsoleErrors(page);

      await page.goto("/");

      await expect(
        page.getByRole("heading", { level: 1, name: "Your words, up and running" }),
      ).toBeVisible();
      await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
      await expect(page.getByText("Describe an app. An agent writes the code in a cloud sandbox, and you watch it run.")).toBeVisible();
      await expect(
        page.getByRole("textbox", { name: "Describe what you want to build" }).first(),
      ).toBeVisible();

      // The navbar collapses the sign-in CTA into a menu below the md breakpoint.
      if (viewport.width < 768) {
        await page.getByRole("button", { name: "Toggle menu" }).click();
      }
      await expect(
        page.getByRole("link", { name: "Log in" }).first(),
      ).toBeVisible();

      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow, "horizontal overflow in px").toBe(0);

      await page.waitForLoadState("networkidle");
      expect(errors).toEqual([]);
    });
  }
});

const FEATURE_TITLES =
  /AI agent with model choice|Live preview & terminal|GitHub import & export|Bring your own key|Skills & integrations|Download as ZIP/;

test.describe("landing copy", () => {
  test("claims only features the product ships", async ({ page }) => {
    await page.goto("/");

    await expect(
      page.getByText(/real-time collaboration|claude-powered|webcontainer|manage branches|deploy|hosting/i),
    ).toHaveCount(0);
    for (const title of [
      "AI agent with model choice",
      "Live preview & terminal",
      "GitHub import & export",
      "Download as ZIP",
    ]) {
      await expect(page.getByRole("heading", { level: 3, name: title })).toBeAttached();
    }
  });
});

test.describe("landing layout", () => {
  test("fits the hero prompt box below the header on mobile", async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto("/");

    const header = await page.locator("header").boundingBox();
    const heading = await page.getByRole("heading", { level: 1, name: "Your words, up and running" }).boundingBox();
    // The line box; the letters start about 12px lower.
    expect(heading!.y).toBeGreaterThanOrEqual(header!.y + header!.height);

    const composer = await page
      .getByRole("textbox", { name: "Describe what you want to build" })
      .first()
      .boundingBox();
    expect(composer!.x).toBeGreaterThanOrEqual(16);
    expect(composer!.x + composer!.width).toBeLessThanOrEqual(375 - 16);
  });

  test("shows the features as two equal columns on tablet", async ({ page }) => {
    await page.setViewportSize({ width: 768, height: 1024 });
    await page.goto("/");

    const titles = page.locator("section h3").filter({ hasText: FEATURE_TITLES });
    await expect(titles).toHaveCount(6);

    const boxes = await titles.evaluateAll((elements) =>
      elements.map((element) => {
        const rect = element.getBoundingClientRect();
        const lineHeight = parseFloat(getComputedStyle(element).lineHeight);
        return { left: Math.round(rect.left), lines: Math.round(rect.height / lineHeight) };
      }),
    );
    expect(new Set(boxes.map((box) => box.left)).size).toBe(2);
    expect(boxes.every((box) => box.lines === 1)).toBe(true);
  });
});

test.describe("landing social proof", () => {
  test("shows real showcase projects and the live project count", async ({ page }) => {
    await page.goto("/");

    const community = page.getByRole("region", { name: "Built with Codenaya" });
    await expect(community).toBeVisible({ timeout: 30_000 });
    await expect(community.getByText(/\d[\d,]* projects built/)).toBeVisible();

    const cards = community.locator('a[href^="/showcase/"]');
    expect(await cards.count()).toBeLessThanOrEqual(6);
  });

  // #253: at tablet width the strip shows full rows, never a lone card.
  test("leaves no orphan card in the strip at 768px", async ({ page }) => {
    await page.setViewportSize({ width: 768, height: 1024 });
    await page.goto("/");

    const community = page.getByRole("region", { name: "Built with Codenaya" });
    await expect(community).toBeVisible({ timeout: 30_000 });
    const cards = community.locator('a[href^="/showcase/"]:visible');
    const tops = await cards.evaluateAll((links) => links.map((link) => Math.round(link.getBoundingClientRect().top)));
    test.skip(tops.length < 2, "Needs at least two showcase entries");

    const perRow = new Map<number, number>();
    for (const top of tops) perRow.set(top, (perRow.get(top) ?? 0) + 1);
    expect([...perRow.values()].every((count) => count >= 2)).toBe(true);
  });
});

test.describe("landing hero picture", () => {
  const posters = (page: Page) => {
    const files: string[] = [];
    page.on("request", (request) => {
      const file = request.url().match(/\/landing\/([\w-]+)\.webp$/);
      if (file && !files.includes(file[1])) files.push(file[1]);
    });
    return files;
  };

  for (const theme of ["light", "dark"] as const) {
    test(`downloads only the ${theme} drawing for this screen`, async ({ page }) => {
      const files = posters(page);
      await page.addInitScript((value) => localStorage.setItem("codenaya-landing-theme", value), theme);
      await page.setViewportSize({ width: 390, height: 844 });
      await page.goto("/");
      await page.waitForLoadState("networkidle");
      const hour = theme === "dark" ? "night" : "day";
      expect(files.sort()).toEqual([`phone-${hour}`, `phone-${hour}-feet`]);
    });
  }

  test("stays a still picture under reduced motion", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/");
    await page.waitForLoadState("networkidle");
    await expect(page.locator(".land-scene canvas")).toHaveCount(0);
  });

  test("shows its words without JavaScript", async ({ browser }) => {
    const context = await browser.newContext({ javaScriptEnabled: false });
    const page = await context.newPage();
    await page.goto("/");
    await expect(page.getByRole("heading", { level: 1, name: "Your words, up and running" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Log in" }).first()).toBeVisible();
    await context.close();
  });
});
