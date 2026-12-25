import { z } from "zod";
import { createTool } from "@inngest/agent-kit";
import {
  FIRECRAWL_NOT_CONFIGURED_MESSAGE,
  getFirecrawl,
} from "@/lib/firecrawl";
import { MAX_SCRAPED_CHARS, MAX_SCRAPE_URLS } from "@/lib/scrape-limits";

const paramsSchema = z.object({
  urls: z
    .array(z.url("Invalid URL format"))
    .min(1, "Provide at least one URL to scrape")
    .max(MAX_SCRAPE_URLS, `Scrape at most ${MAX_SCRAPE_URLS} URLs at a time`),
});

export const createScrapeUrlsTool = () => {
  return createTool({
    name: "scrapeUrls",
    description:
      "Scrape content from URLs to get documentation or reference material. Use this when the user provides URLs or references external documentation. Returns markdown content from the scraped pages.",
    parameters: z.object({
      urls: z.array(z.string()).describe("Array of URLs to scrape for content"),
    }),
    handler: async (params, { step: toolStep }) => {
      const parsed = paramsSchema.safeParse(params);
      if (!parsed.success) {
        return `Error: ${parsed.error.issues[0].message}`;
      }

      const { urls } = parsed.data;

      const firecrawl = getFirecrawl();
      if (!firecrawl) {
        return `Error: ${FIRECRAWL_NOT_CONFIGURED_MESSAGE}`;
      }

      try {
        return await toolStep?.run("scrape-urls", async () => {
          const results: { url: string; content: string }[] = [];

          for (const url of urls) {
            try {
              const result = await firecrawl.scrape(url, {
                formats: ["markdown"],
              });

              if (result.markdown) {
                results.push({
                  url,
                  content: result.markdown.slice(0, MAX_SCRAPED_CHARS),
                });
              }
            } catch {
              results.push({
                url,
                content: `Failed to scrape URL: ${url}`,
              });
            }
          }

          if (results.length === 0) {
            return "No content could be scraped from the provided URLs.";
          }

          // The pages share what one page may take: a result stays whole in the history for several turns, and
          // ten full pages alone would fill many models' context.
          let left = MAX_SCRAPED_CHARS;
          const shared = results.map(({ url, content }, i) => {
            const share = Math.floor(left / (results.length - i));
            const kept = content.slice(0, share);
            left -= kept.length;
            return {
              url,
              content: kept.length < content.length
                ? `${kept}\n[Cut at ${share} characters, because the pages of one call share a limit. Scrape this URL alone to see more.]`
                : kept,
            };
          });

          return JSON.stringify(shared);
        });
      } catch (error) {
        return `Error scraping URLs: ${error instanceof Error ? error.message : "Unknown error"}`;
      }
    }
  });
};
