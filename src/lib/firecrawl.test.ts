import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Firecrawl is optional. These tests pin the not-configured path: importing
 * the module must not construct a client (that broke `next build`), and the
 * scrape tool must report a clear error instead of throwing.
 */

describe("getFirecrawl", () => {
  beforeEach(() => {
    vi.resetModules();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("returns null when FIRECRAWL_API_KEY is unset", async () => {
    vi.stubEnv("FIRECRAWL_API_KEY", "");
    const { getFirecrawl } = await import("./firecrawl");

    expect(getFirecrawl()).toBeNull();
  });

  it("creates the client once when the key is set", async () => {
    vi.stubEnv("FIRECRAWL_API_KEY", "fc-test");
    const { getFirecrawl } = await import("./firecrawl");

    const client = getFirecrawl();
    expect(client).not.toBeNull();
    expect(getFirecrawl()).toBe(client);
  });
});

describe("scrapeUrls tool without FIRECRAWL_API_KEY", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("returns a not-configured error instead of scraping", async () => {
    vi.stubEnv("FIRECRAWL_API_KEY", "");
    const { FIRECRAWL_NOT_CONFIGURED_MESSAGE } = await import("./firecrawl");
    const { createScrapeUrlsTool } = await import(
      "@/features/conversations/inngest/tools/scrape-urls"
    );
    const step = { run: vi.fn() };

    const tool = createScrapeUrlsTool();
    const result = await tool.handler(
      { urls: ["https://example.com"] },
      // Only `step` is read by the handler.
      { step } as unknown as Parameters<typeof tool.handler>[1]
    );

    expect(result).toBe(`Error: ${FIRECRAWL_NOT_CONFIGURED_MESSAGE}`);
    expect(step.run).not.toHaveBeenCalled();
  });

  it("shares one page's limit between the pages of a call, and says which were cut", async () => {
    vi.stubEnv("FIRECRAWL_API_KEY", "fc-test");
    const { getFirecrawl } = await import("./firecrawl");
    const { MAX_SCRAPED_CHARS } = await import("./scrape-limits");
    const { createScrapeUrlsTool } = await import(
      "@/features/conversations/inngest/tools/scrape-urls"
    );
    const lengths: Record<string, number> = { "https://a.example/": 100, "https://b.example/": 80_000, "https://c.example/": 80_000 };
    vi.spyOn(getFirecrawl()!, "scrape").mockImplementation(async (url) => ({ markdown: "~".repeat(lengths[String(url)]) }) as never);
    const tool = createScrapeUrlsTool();
    const scrape = async (urls: string[]) => JSON.parse(await tool.handler(
      { urls },
      { step: { run: (_id: string, fn: () => unknown) => fn() } } as unknown as Parameters<typeof tool.handler>[1]
    ) as string).map(({ content }: { content: string }) => [content.split("~").length - 1, content.includes("Scrape this URL alone")]);

    const share = (MAX_SCRAPED_CHARS - 100) / 2;
    expect(await scrape(Object.keys(lengths))).toEqual([[100, false], [share, true], [share, true]]);
    expect(await scrape(["https://b.example/"])).toEqual([[MAX_SCRAPED_CHARS, false]]);
  });

  it("rejects more than MAX_SCRAPE_URLS URLs before scraping (#242)", async () => {
    const { MAX_SCRAPE_URLS } = await import("./scrape-limits");
    const { createScrapeUrlsTool } = await import(
      "@/features/conversations/inngest/tools/scrape-urls"
    );
    const step = { run: vi.fn() };

    const tool = createScrapeUrlsTool();
    const result = await tool.handler(
      { urls: Array.from({ length: MAX_SCRAPE_URLS + 1 }, (_, i) => `https://example.com/${i}`) },
      { step } as unknown as Parameters<typeof tool.handler>[1]
    );

    expect(result).toBe(`Error: Scrape at most ${MAX_SCRAPE_URLS} URLs at a time`);
    expect(step.run).not.toHaveBeenCalled();
  });
});
