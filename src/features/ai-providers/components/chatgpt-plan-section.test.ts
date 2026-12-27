import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ keys: [] as unknown[] }));
vi.mock("../hooks/use-ai-providers", () => ({
  useAiProviderKeys: () => mocks.keys, aiProviderRequestError: vi.fn(), disconnectChatGpt: vi.fn(), testAiProviderKey: vi.fn(),
}));

import type { AiProviderKeySummary } from "../../../../convex/aiProviders";
import { ChatGptPlanSection } from "./chatgpt-plan-section";
import { PlanUsageNote } from "./plan-usage-note";

const account = {
  _id: "key_1", provider: "chatgpt", label: "ChatGPT", maskedPreview: "someone@example.com", status: "active", models: [],
} as unknown as AiProviderKeySummary;
const render = (props: Parameters<typeof ChatGptPlanSection>[0]) => renderToStaticMarkup(createElement(ChatGptPlanSection, props));

describe("ChatGptPlanSection", () => {
  it("shows nothing on a server without a ChatGPT sign-in", () => {
    expect(render({ available: false })).toBe("");
  });

  it("offers the sign-in, and says what a plan can't do", () => {
    const html = render({ available: true });
    expect(html).toContain("Continue with ChatGPT");
    expect(html).toContain("data-oai-siwc-button");
    expect(html).toContain("Pictures, voice typing and bots can&#x27;t.");
  });

  it("shows a connected account with what can be done about it", () => {
    const html = render({ available: true, account });
    for (const text of ["Connected", "someone@example.com", "Manage usage", "Test", "Reconnect", "Disconnect"]) expect(html).toContain(text);
    expect(html).not.toContain("Continue with ChatGPT");
  });

  it("asks for a new sign-in once it ended", () => {
    const html = render({ available: true, account: { ...account, status: "invalid" } });
    expect(html).toContain("Sign-in ended");
    expect(html).toContain("Continue with ChatGPT");
  });

  it("still lets a user disconnect when the server's sign-in was turned off", () => {
    const html = render({ available: false, account });
    expect(html).toContain("Disconnect");
    expect(html).not.toContain("Reconnect");
  });
});

describe("PlanUsageNote", () => {
  it("shows only for a model of the ChatGPT account", () => {
    mocks.keys = [account, { _id: "key_2", provider: "openai" }];
    const note = (keyId?: string) => renderToStaticMarkup(createElement(PlanUsageNote, { keyId }));
    expect(note("key_1")).toContain("Using ChatGPT plan");
    expect(note("key_2")).toBe("");
    expect(note()).toBe("");
  });
});
