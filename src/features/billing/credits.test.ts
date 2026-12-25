import { describe, expect, it } from "vitest";

import {
  costUsd,
  creditRefusal,
  creditStanding,
  creditsForCost,
  currentUsage,
  minRunCredits,
  PLATFORM_UNAVAILABLE_MESSAGE,
  platformCreditRefusal,
  estimateCall,
  usageOfResponse,
} from "./credits";
import { PLANS } from "./plans";

const OCT_29 = Date.UTC(2026, 9, 29, 4, 30);
const OCT_1 = Date.UTC(2026, 9, 1);
const OCT_29_START = Date.UTC(2026, 9, 29);

describe("usageOfResponse", () => {
  it("reads OpenAI chat and Anthropic usage, Anthropic cache tokens included", () => {
    expect(usageOfResponse(JSON.stringify({ usage: { prompt_tokens: 1200, completion_tokens: 300 } }))).toEqual({
      inputTokens: 1200,
      outputTokens: 300,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
    });
    expect(
      usageOfResponse(
        JSON.stringify({
          usage: { input_tokens: 100, cache_creation_input_tokens: 50, cache_read_input_tokens: 25, output_tokens: 40 },
        }),
      ),
    ).toEqual({ inputTokens: 175, outputTokens: 40, cacheReadTokens: 25, cacheWriteTokens: 50 });
  });

  it("reads OpenRouter cache tokens for Claude only", () => {
    const usage = {
      prompt_tokens: 10_000,
      completion_tokens: 60,
      prompt_tokens_details: { cached_tokens: 8_000, cache_write_tokens: 1_500 },
    };
    expect(usageOfResponse(JSON.stringify({ model: "anthropic/claude-sonnet-5.5", usage }))).toEqual({
      inputTokens: 10_000,
      outputTokens: 60,
      cacheReadTokens: 8_000,
      cacheWriteTokens: 1_500,
    });
    // Other models' cache rates vary: their cached input stays at full price.
    expect(usageOfResponse(JSON.stringify({ model: "openai/gpt-5.5", usage }))).toMatchObject({
      inputTokens: 10_000,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      fullPriceCacheTokens: 8_000,
    });
  });

  it("charges another model's cached input like any other", () => {
    const pricing = { mode: "split" as const, inputUsdPerMTok: 1, outputUsdPerMTok: 5 };
    expect(costUsd(pricing, { inputTokens: 1_000_000, outputTokens: 0, fullPriceCacheTokens: 800_000 })).toBe(1);
  });

  it("is zero for a response without usage or with junk in it", () => {
    for (const raw of [undefined, "", "not json", "{}", JSON.stringify({ usage: { prompt_tokens: -5, completion_tokens: "9" } })]) {
      expect(usageOfResponse(raw)).toEqual({ inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 });
    }
  });
});

describe("estimateCall", () => {
  const split = { mode: "split" as const, inputUsdPerMTok: 10, outputUsdPerMTok: 50 };

  it("prices the text of a request, without its inline images", () => {
    const body = { messages: [
      { content: "x".repeat(3_000) },
      { content: [
        { text: "y".repeat(1_000) },
        { image_url: { url: `data:image/png;base64,${"z".repeat(9_000)}` } },
        { source: { type: "base64", data: "z".repeat(9_000) } },
      ] },
    ] };
    expect(estimateCall(body, split)).toEqual({ inputTokens: 1_000, cacheReadTokens: 0, inputUsd: 0.01, outputUsdPerMTok: 50 });
    expect(estimateCall(body, { mode: "blended", usdPerMTok: 2 })).toMatchObject({ inputUsd: 0.002, outputUsdPerMTok: 2 });
  });

  it("counts what the prompt cache holds at the read price, never more than the request", () => {
    const body = { prompt: "x".repeat(4_000) };
    expect(estimateCall(body, split, 500)).toMatchObject({ cacheReadTokens: 500, inputUsd: 0.0055 });
    expect(estimateCall(body, split, 9_999)).toMatchObject({ cacheReadTokens: 1_000, inputUsd: 0.001 });
  });
});

describe("costs and credits", () => {
  it("prices blended and split routes per 1M tokens", () => {
    const usage = { inputTokens: 750_000, outputTokens: 250_000 };
    expect(costUsd({ mode: "blended", usdPerMTok: 8 }, usage)).toBe(8);
    expect(costUsd({ mode: "split", inputUsdPerMTok: 4, outputUsdPerMTok: 20 }, usage)).toBe(8);
  });

  it("prices cache reads at 0.1x and cache writes at 1.25x the input price", () => {
    const split = { mode: "split", inputUsdPerMTok: 4, outputUsdPerMTok: 20 } as const;
    // 1M in: 200k uncached, 600k read, 200k written; no output.
    const usage = { inputTokens: 1_000_000, outputTokens: 0, cacheReadTokens: 600_000, cacheWriteTokens: 200_000 };
    // 0.2 × $4 + 0.6 × $0.40 + 0.2 × $5 = $0.80 + $0.24 + $1.00
    expect(costUsd(split, usage)).toBeCloseTo(2.04, 10);
    expect(costUsd({ mode: "blended", usdPerMTok: 8 }, usage)).toBeCloseTo(4.08, 10);
    // The same input uncached costs $4: a cache hit is never charged full price.
    expect(costUsd(split, { inputTokens: 1_000_000, outputTokens: 0 })).toBe(4);
  });

  it("charges a cached agent step about a third of an uncached one", () => {
    const split = { mode: "split", inputUsdPerMTok: 2, outputUsdPerMTok: 10 } as const;
    const step = (cached: number) => costUsd(split, { inputTokens: 30_000, outputTokens: 1_000, cacheReadTokens: cached });
    expect(step(0)).toBeCloseTo(0.07, 10);
    // 27k of 30k read from the cache: 3k × $2 + 27k × $0.20 + 1k × $10, per 1M.
    expect(step(27_000)).toBeCloseTo(0.0214, 10);
  });

  it("charges cost × 1.5 in cents, rounded up, without float drift", () => {
    expect(creditsForCost(0)).toBe(0);
    expect(creditsForCost(0.1)).toBe(15);
    expect(creditsForCost(0.0001)).toBe(1);
    expect(creditsForCost(0.08)).toBe(12);
  });
});

describe("standing", () => {
  const usage = { periodStartsAt: OCT_1, periodUsed: 0, dayStartsAt: OCT_29_START, dayUsed: 55 };

  it("leaves the smaller of the month and the day on Free", () => {
    expect(creditStanding(PLANS.free, usage, OCT_29)).toEqual({
      monthLeft: 20,
      dayLeft: 5,
      left: 5,
      monthResetsAt: Date.UTC(2026, 10, 1),
      dayResetsAt: Date.UTC(2026, 9, 30),
    });
    expect(creditStanding(PLANS.pro, usage, OCT_29)).toMatchObject({ dayLeft: null, left: 2_000 });
  });

  it("resets a past day and month lazily, and never goes below 0", () => {
    const tomorrow = Date.UTC(2026, 9, 30, 1);
    expect(currentUsage(usage, tomorrow)).toMatchObject({ periodUsed: 0, dayUsed: 0 });
    expect(currentUsage(usage, Date.UTC(2026, 10, 2))).toMatchObject({ periodUsed: 0, dayUsed: 0 });
    expect(creditStanding(PLANS.free, { ...usage, dayUsed: 70 }, OCT_29).dayLeft).toBe(0);
    // December rolls into January.
    expect(creditStanding(PLANS.free, null, Date.UTC(2026, 11, 15)).monthResetsAt).toBe(Date.UTC(2027, 0, 1));
  });

  it("refuses a run once the month or the day is spent", () => {
    expect(creditRefusal(PLANS.free, null, OCT_29)).toBeNull();
    expect(creditRefusal(PLANS.free, { ...usage, dayUsed: 60 }, OCT_29)).toBe("day_used_up");
    expect(creditRefusal(PLANS.free, { ...usage, periodUsed: 300, dayUsed: 60 }, OCT_29)).toBe("month_used_up");
    // Yesterday's cap doesn't carry over.
    expect(creditRefusal(PLANS.free, { ...usage, dayUsed: 60 }, Date.UTC(2026, 9, 30, 1))).toBeNull();
  });

  it("refuses a run the credits left can't cover one step of (#643)", () => {
    // Sonnet 5.5's price: 30k in, 2k out is $0.08, so 12 credits.
    const sonnet = minRunCredits({ mode: "split", inputUsdPerMTok: 2, outputUsdPerMTok: 10 });
    expect(sonnet).toBe(12);
    expect(minRunCredits(undefined)).toBe(1);
    expect(minRunCredits({ mode: "blended", usdPerMTok: 0 })).toBe(1);
    // 7 left today, as in the issue.
    expect(creditRefusal(PLANS.free, { ...usage, dayUsed: 53 }, OCT_29, sonnet)).toBe("day_used_up");
    expect(creditRefusal(PLANS.free, { ...usage, dayUsed: 48 }, OCT_29, sonnet)).toBeNull();
    expect(creditRefusal(PLANS.pro, { ...usage, periodUsed: 1_995 }, OCT_29, sonnet)).toBe("month_used_up");
    expect(creditRefusal(PLANS.pro, { ...usage, periodUsed: 1_988 }, OCT_29, sonnet)).toBeNull();
  });
});

describe("platformCreditRefusal", () => {
  const free = {
    plan: "free" as const,
    platformAllowed: true,
    creditsLeft: 18,
    dayLeft: 58,
    freeRemaining: 18,
    paidCreditsRemaining: 0,
    debt: 0,
  };
  const pro = { ...free, plan: "pro" as const, dayLeft: null, freeRemaining: null, paidCreditsRemaining: 18 };
  const spentFree = { ...free, creditsLeft: 0, freeRemaining: 0 };
  const cappedToday = { ...free, dayLeft: 5, creditsLeft: 5 };

  it("allows a run the credits cover, and refuses a blocked account", () => {
    expect(platformCreditRefusal(free, 18)).toBeNull();
    expect(platformCreditRefusal({ ...free, platformAllowed: false })).toBe(PLATFORM_UNAVAILABLE_MESSAGE);
  });

  it("says what the model needs and what is left when some credits remain", () => {
    expect(platformCreditRefusal(free, 20)).toBe(
      "This model needs about 20 credits to start, and you have 18 left this month. Pick a cheaper model, or add your own key in Settings → AI providers.",
    );
    expect(platformCreditRefusal(cappedToday, 20)).toBe(
      "This model needs about 20 credits to start, and you have 5 left today. Your daily limit resets at midnight UTC. Pick a cheaper model, or add your own key in Settings → AI providers.",
    );
    // Pro credits, and paid credits kept on Free, aren't a monthly allowance.
    expect(platformCreditRefusal(pro, 20)).toContain("you have 18 left. ");
    expect(platformCreditRefusal({ ...free, freeRemaining: 8, paidCreditsRemaining: 10 }, 20)).toContain("you have 18 left. ");
  });

  it("suggests a cheaper model only when one fits", () => {
    expect(platformCreditRefusal(free, 20, false)).toBe(
      "This model needs about 20 credits to start, and you have 18 left this month. Add your own key in Settings → AI providers.",
    );
  });

  it("says when credits come back once none remain, never suggesting a cheaper model", () => {
    const ownKey = "To keep going now, add your own key in Settings → AI providers.";
    expect(platformCreditRefusal(spentFree, 20)).toBe(
      `Your credits are used up. Your monthly credits reset at midnight UTC on the 1st. ${ownKey}`,
    );
    expect(platformCreditRefusal({ ...cappedToday, dayLeft: 0, creditsLeft: 0 }, 20)).toBe(
      `You've reached today's credit limit. It resets at midnight UTC. ${ownKey}`,
    );
    expect(platformCreditRefusal({ ...pro, creditsLeft: 0, paidCreditsRemaining: 0 }, 20)).toBe(
      `Your credits are used up. You get more when your subscription renews. ${ownKey}`,
    );
    // With the balance gone too, tomorrow's daily reset wouldn't help.
    expect(platformCreditRefusal({ ...spentFree, dayLeft: 0 })).toContain("on the 1st");
  });
});
