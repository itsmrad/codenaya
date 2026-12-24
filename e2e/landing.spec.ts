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
        page.getByRole("link", { name: "Sign in" }).first(),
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

test.describe("landing copy", () => {
  test("claims only features the product ships", async ({ page }) => {
    await page.goto("/");

    await expect(
      page.getByText(/real-time collaboration|claude-powered|webcontainer|manage branches|deploy|hosting/i),
    ).toHaveCount(0);
    // Each of these was read in the code: the import and export dialogs, the
    // approval gate, the variables dialog, the per-project links and publishing.
    const trip = page.getByRole("region", { name: "From GitHub and back" });
    await expect(trip.getByText("A public repository needs no GitHub connection.").filter({ visible: true })).toHaveCount(1);
    await expect(trip.getByText("The first export makes a new repository, private by default. After that, you push and pull.")).toBeVisible();
    await expect(trip.getByText("Or take it as a ZIP")).toBeVisible();
    await expect(trip.getByText("Both ways out are checked for secrets first.")).toBeVisible();
    const control = page.getByRole("region", { name: "You stay in control" });
    await expect(control.getByText("Before the agent changes or deletes data there, it stops and asks.")).toBeVisible();
    await expect(control.getByText("No answer in 15 minutes counts as no.")).toBeVisible();
    await expect(control.getByText("cannot be shown again once you save it.")).toBeVisible();
    await expect(control.getByRole("link", { name: "See pricing" })).toHaveAttribute("href", "/pricing");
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

  for (const width of [360, 768, 1024, 1920]) {
    test(`keeps the round trip's words beside its road at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.goto("/");

      const { roadLeft, words, button, turn } = await page.locator(".trip-road").evaluate((road) => {
        const right = (selector: string) => {
          const range = document.createRange();
          range.selectNodeContents(road.querySelector(selector)!);
          return range.getBoundingClientRect().right;
        };
        const lane = road.querySelector(".trip-in")!.getBoundingClientRect().height;
        const edge = road.getBoundingClientRect().right;
        return {
          roadLeft: edge - lane,
          words: [right("h2 span"), right("h2 span + span"), right(".trip-say")],
          button: road.querySelector("button")!.getBoundingClientRect().right,
          turn: edge - lane / 2,
        };
      });
      expect(Math.max(...words)).toBeLessThan(roadLeft);
      expect(button).toBeLessThan(turn);
    });
  }
});

test.describe("landing round trip", () => {
  test("takes a repository to the import link, without JavaScript", async ({ browser }) => {
    const context = await browser.newContext({ javaScriptEnabled: false });
    const page = await context.newPage();
    await page.goto("/");
    await page.getByRole("textbox", { name: "Repository URL" }).fill("https://github.com/vercel/next.js");
    await page.getByRole("button", { name: "Import" }).click();
    await expect(page).toHaveURL(/\/import\?repo=https%3A%2F%2Fgithub\.com%2Fvercel%2Fnext\.js$/);
    await context.close();
  });
});

test.describe("landing approval", () => {
  for (const width of [360, 768, 1440]) {
    test(`stays labelled an example, and still, through both answers at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.goto("/");
      const card = page.locator(".control-prompt");
      const height = async () => (await card.boundingBox())!.height;
      const before = await height();

      for (const answer of ["Deny", "Approve this run"]) {
        await card.getByText(answer, { exact: true }).click();
        await expect(card.getByRole("radio", { name: answer })).toBeChecked();
        await expect(card.getByText("Example", { exact: true })).toBeVisible();
        expect(await height()).toBe(before);
      }
    });
  }

  test("shows what each answer does, by keyboard, and asks again", async ({ page }) => {
    await page.goto("/");
    const ask = page.getByRole("form", { name: "Example approval" });
    await expect(ask.getByText("Waiting for your decision.")).toBeVisible();

    await ask.getByRole("radio", { name: "Deny" }).focus();
    await page.keyboard.press("Space");
    await expect(ask.getByText("Denied. Nothing ran.")).toBeVisible();
    await expect(ask.getByText("Waiting for your decision.")).toBeHidden();

    await page.keyboard.press("ArrowRight");
    await expect(ask.getByText("Approved, for this one call.")).toBeVisible();
    await expect(ask.getByText("Denied. Nothing ran.")).toBeHidden();

    await page.keyboard.press("Tab");
    await page.keyboard.press("Enter");
    await expect(ask.getByText("Waiting for your decision.")).toBeVisible();
    await expect(ask.getByRole("radio", { checked: true })).toHaveCount(0);
  });
});

test.describe("landing example run", () => {
  const count = (page: Page) => page.locator(".w-ring span");

  test("ticks its own habits in view until the visitor takes over", async ({ page }) => {
    await page.goto("/");
    await page.getByRole("group", { name: "Example run" }).scrollIntoViewIfNeeded();
    await page.locator(".w-app").scrollIntoViewIfNeeded();
    await expect(count(page)).not.toHaveText("0/3", { timeout: 10_000 });

    const stretch = page.getByRole("button", { name: "Stretch, done today" });
    await stretch.focus();
    const before = await stretch.getAttribute("aria-pressed");
    await page.keyboard.press("Enter");
    await expect(stretch).toHaveAttribute("aria-pressed", before === "true" ? "false" : "true");
    const mine = await count(page).textContent();
    // Two of its own beats.
    await page.waitForTimeout(2_800);
    await expect(count(page)).toHaveText(mine!);
  });

  test("stays still under reduced motion", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/");
    await page.locator(".w-app").scrollIntoViewIfNeeded();
    await expect(page.getByText("Your habit tracker is running.")).toBeVisible();
    await page.waitForTimeout(2_800);
    await expect(count(page)).toHaveText("0/3");
    expect(await page.locator(".watch").evaluate((node) => node.getAnimations({ subtree: true }).length)).toBe(0);
  });

  test("keeps the built app working: a missed day does not end the streak", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/");
    const stretch = page.getByRole("listitem").filter({ hasText: "Stretch" });
    await expect(stretch).toContainText("5 days");
    await stretch.getByRole("button", { name: "Stretch, done today" }).click();
    await expect(stretch).toContainText("6 days");
    await expect(count(page)).toHaveText("1/3");
  });
});

test.describe("landing model and key", () => {
  test("names the key that runs the chosen model, by keyboard, with nothing to type a key into", async ({ page }) => {
    await page.goto("/");
    const section = page.getByRole("region", { name: "Your model, your key" });
    await expect(section.getByRole("button", { name: "Claude" })).toHaveAttribute("aria-pressed", "true");
    await expect(section.getByText("Claude runs on your Anthropic key")).toBeVisible();
    await expect(section.getByText("Your OpenRouter key works too.")).toBeVisible();
    await section.getByRole("button", { name: "GPT" }).focus();
    await page.keyboard.press("Enter");
    await expect(section.getByRole("button", { name: "GPT" })).toHaveAttribute("aria-pressed", "true");
    await expect(section.getByText("GPT runs on your OpenAI key")).toBeVisible();
    await section.getByRole("button", { name: "Llama" }).press("Enter");
    await expect(section.getByText("Llama runs on your OpenRouter key")).toBeVisible();
    await expect(section.getByText("key works too.")).toHaveCount(0);
    await expect(section.getByRole("textbox")).toHaveCount(0);
  });
});

test.describe("the end of the landing page", () => {
  test("opens an answer from the keyboard", async ({ page }) => {
    await page.goto("/");
    const faq = page.getByRole("region", { name: "Before you start" });
    await expect(faq.getByText("Your app runs online, with a live preview and a terminal.")).toBeVisible();
    const answer = faq.getByText("A skill is a SKILL.md with your instructions.");
    await expect(answer).toBeHidden();
    await faq.locator("summary", { hasText: "Can I teach it how I work?" }).focus();
    await page.keyboard.press("Enter");
    await expect(answer).toBeVisible();
  });

  test("the closing button puts the cursor in the hero's prompt box", async ({ page }) => {
    await page.goto("/");
    const close = page.getByRole("region", { name: "Say the word" });
    await close.scrollIntoViewIfNeeded();
    await close.getByRole("link", { name: "Write your first prompt" }).press("Enter");
    const box = page.getByRole("textbox", { name: "Describe what you want to build" });
    await expect(box).toBeFocused();
    await expect(box).toBeInViewport();
    await expect.poll(() => page.evaluate(() => scrollY)).toBe(0);
    await page.keyboard.type("A reading log");
    await expect(box).toHaveValue("A reading log");
  });

  // The strip shows only with three pictured projects (community-strip.test.ts).
  test("shares its last row's bottom edge between the large picture and the small ones", async ({ page }) => {
    await page.goto("/");
    const pictures = page.getByRole("region", { name: "Built with Codenaya" }).locator("img");
    // The projects come over a socket, which "networkidle" does not wait for.
    const shown = await pictures.first().waitFor({ timeout: 5_000 }).then(() => true, () => false);
    test.skip(!shown, "Needs three showcase entries with a picture");
    const [large, , last] = await pictures.evaluateAll((images) => images.map((image) => image.getBoundingClientRect()));
    expect(Math.abs(large.bottom - last.bottom)).toBeLessThan(1);
    expect(large.width / large.height).toBeCloseTo(1.6, 1);
  });
});

test.describe("landing hero picture", () => {
  const drawings = (page: Page) => {
    const files = new Set<string>();
    page.on("request", (request) => {
      const file = request.url().match(/\/landing\/([\w-]+\.)(webp|webm|mp4)$/);
      // The browser picks one of the loop's two formats.
      if (file) files.add(file[1] + (file[2] === "webp" ? "webp" : "loop"));
    });
    return files;
  };

  for (const theme of ["light", "dark"] as const) {
    test(`downloads only the ${theme} drawing and its loop for this screen`, async ({ page }) => {
      const files = drawings(page);
      await page.clock.setFixedTime(new Date(2026, 0, 15, 12));
      await page.addInitScript((value) => localStorage.setItem("codenaya-landing-theme", value), theme);
      await page.setViewportSize({ width: 390, height: 844 });
      await page.goto("/");
      await expect(page.locator(".land-scene video[data-live]")).toBeVisible();
      const hour = theme === "dark" ? "night" : "day";
      const heroFiles = [...files].filter((file) => file.startsWith("hero-")).sort();
      expect(heroFiles).toEqual([`hero-phone-${hour}.loop`, `hero-phone-${hour}.webp`, `hero-phone-front-${hour}.webp`].sort());
    });
  }

  test("can be paused", async ({ page }) => {
    await page.goto("/");
    const paused = () => page.locator(".land-scene video").evaluate((video: HTMLVideoElement) => video.paused);
    await expect.poll(paused).toBe(false);
    await page.getByRole("button", { name: "Pause the moving picture" }).click();
    await expect.poll(paused).toBe(true);
    await page.getByRole("button", { name: "Play the moving picture" }).click();
    await expect.poll(paused).toBe(false);
  });

  test("stays a still picture under reduced motion", async ({ page }) => {
    const files = drawings(page);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/");
    await page.waitForLoadState("networkidle");
    await expect(page.locator(".land-scene video")).toHaveCount(0);
    expect([...files].filter((file) => file.endsWith(".loop"))).toEqual([]);
  });

  test("stays a still picture for a visitor who saves data", async ({ page }) => {
    const files = drawings(page);
    await page.addInitScript(() => Object.defineProperty(navigator, "connection", { value: { saveData: true } }));
    await page.goto("/");
    await page.waitForLoadState("networkidle");
    await expect(page.locator(".land-scene video")).toHaveCount(0);
    expect([...files].filter((file) => file.endsWith(".loop"))).toEqual([]);
  });

  test("shows its words without JavaScript", async ({ browser }) => {
    const context = await browser.newContext({ javaScriptEnabled: false });
    const page = await context.newPage();
    await page.goto("/");
    await expect(page.getByRole("heading", { level: 1, name: "Your words, up and running" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Sign in" }).first()).toBeVisible();
    await expect(page.getByText("Your habit tracker is running.")).toBeVisible();
    await expect(page.getByText("Claude runs on your Anthropic key")).toBeVisible();
    await expect(page.getByRole("heading", { level: 2, name: "Your model, your key" })).toBeVisible();
    await page.locator("summary", { hasText: "What can it build?" }).click();
    await expect(page.getByText("Web apps in React")).toBeVisible();
    await expect(page.getByRole("link", { name: "Write your first prompt" })).toHaveAttribute("href", "#top");
    await expect(page.getByText("Supabase wants to run")).toBeVisible();
    await page.getByText("Deny", { exact: true }).click();
    await expect(page.getByText("Denied. Nothing ran.")).toBeVisible();
    await context.close();
  });
});

test.describe("time of day", () => {
  // One moment, two places: 12:30 in Kolkata is 02:00 in New York.
  for (const [timezoneId, theme, hour] of [["Asia/Kolkata", "light", "day"], ["America/New_York", "dark", "night"]] as const) {
    test.describe(timezoneId, () => {
      test.use({ timezoneId });

      test(`shows the ${hour} to a first visitor, and remembers another choice`, async ({ page }) => {
        const errors = collectConsoleErrors(page);
        await page.clock.setFixedTime("2026-01-15T07:00:00Z");
        await page.goto("/");

        const land = page.locator(".land-scene");
        await expect(page.locator(`div.${theme}:has(.land-scene)`)).toHaveCount(1);
        await expect(land.locator(`picture[data-hour="${hour}"] img`)).toBeVisible();

        const other = theme === "dark" ? "light" : "dark";
        await page.getByRole("button", { name: `Switch to ${other} theme` }).first().click();
        await expect(page.locator(`div.${other}:has(.land-scene)`)).toHaveCount(1);
        await page.reload();
        await expect(page.locator(`div.${other}:has(.land-scene)`)).toHaveCount(1);

        // Back to what the clock shows, it follows the clock again.
        await page.getByRole("button", { name: `Switch to ${theme} theme` }).first().click();
        await expect(page.locator(`div.${theme}:has(.land-scene)`)).toHaveCount(1);
        expect(await page.evaluate(() => localStorage.getItem("codenaya-landing-theme"))).toBeNull();
        expect(errors).toEqual([]);
      });
    });
  }

  test("shows the day at noon to a visitor who set the app itself to dark", async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem("theme", "dark"));
    await page.clock.setFixedTime(new Date(2026, 0, 15, 12));
    await page.goto("/");
    await expect(page.locator("html")).toHaveClass(/\bdark\b/);
    await expect(page.locator('.land-scene picture[data-hour="day"] img')).toBeVisible();
    await expect(page.locator('.land-scene picture[data-hour="night"] img')).toBeHidden();
  });
});
