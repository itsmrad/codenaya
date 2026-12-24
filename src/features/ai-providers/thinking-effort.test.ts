import { expect, it } from "vitest";

import { effortLevel, takesEffort } from "./thinking-effort";

it.each([
  ["openrouter", "anthropic/claude-opus-5.6", "low", "high"],
  ["anthropic", "claude-opus-5-6", "low", "high"],
  ["openrouter", "x-ai/grok-4.7", "low", "xhigh"],
  ["openrouter", "deepseek/deepseek-v4-pro-0813", "low", "max"],
] as const)("%s %s: quick is %s, deep is %s", (provider, model, quick, deep) => {
  expect(effortLevel(provider, model, "quick")).toBe(quick);
  expect(effortLevel(provider, model, "deep")).toBe(deep);
});

it.each([
  ["openrouter", "meta-llama/llama-4-maverick"], // doesn't think
  ["openrouter", "moonshotai/kimi-k3"], // already at its most
  ["anthropic", "claude-haiku-4-5"], // refuses the field
  ["openai", "gpt-6.1-sol"],
  ["groq", "openai/gpt-oss-120b"],
  ["custom", "claude-opus-5-6"],
  ["openrouter", "constructor"],
] as const)("%s %s offers no choice", (provider, model) => {
  expect(takesEffort(provider, model)).toBe(false);
});
