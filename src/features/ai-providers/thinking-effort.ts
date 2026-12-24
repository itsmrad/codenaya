import type { Infer } from "convex/values";

import type { thinkingEffortValidator } from "../../../convex/schema";
import type { AiProviderId } from "./registry";

/**
 * How hard a project's agent thinks, next to its model. Absent is Normal, which
 * sends nothing and leaves the model at its own default. Pure and client-safe.
 */
export type ThinkingEffort = Infer<typeof thinkingEffortValidator>;

/**
 * What Deep asks each model for: a level it supports above its default
 * (2026-12-24: OpenRouter's `reasoning.supported_efforts`, Anthropic's effort page).
 * All of them take "low", which is Quick. Models that already think as hard as
 * they can by default, or take no level in between, are left out.
 */
const DEEP: Record<string, "high" | "xhigh" | "max"> = {
  "claude-opus-5-6": "high",
  "claude-sonnet-5-6": "high",
  "claude-haiku-5-5": "high",
  "claude-fable-5-2": "xhigh",
  "claude-opus-5-5": "xhigh",
  "claude-sonnet-5-5": "xhigh",
  "claude-fable-5-1": "xhigh",
  "gpt-5-6-luna": "high",
  "gpt-6-1-sol": "high",
  "gpt-6-luna": "high",
  "gemini-3-1-pro-preview": "high",
  "gemini-3-8-flash": "high",
  "grok-4-7": "xhigh",
  "deepseek-v4-pro-0813": "max",
};

/** The level to ask `provider` for, or undefined where it can't be chosen. `modelId` is the provider's own id. */
export const effortLevel = (provider: AiProviderId, modelId: string, effort: ThinkingEffort) => {
  // shortcut: OpenAI's and Groq's own endpoints are left out until a run with tools has been tried on them.
  if (provider !== "openrouter" && provider !== "anthropic") return undefined;
  // "anthropic/claude-opus-5.6" on OpenRouter is "claude-opus-5-6" on Anthropic.
  const name = modelId.slice(modelId.indexOf("/") + 1).replaceAll(".", "-");
  if (!Object.hasOwn(DEEP, name)) return undefined;
  return effort === "quick" ? "low" : DEEP[name];
};

export const takesEffort = (provider: AiProviderId, modelId: string) => effortLevel(provider, modelId, "quick") !== undefined;
