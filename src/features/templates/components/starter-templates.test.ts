import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";

import { wantsExpo } from "@/features/conversations/inngest/expo-starter";

import { EXPO_TEMPLATE, STARTER_TEMPLATES } from "../templates";
import { StarterTemplates } from "./starter-templates";

vi.mock("convex/react", () => ({ useConvexAuth: () => ({ isLoading: false, isAuthenticated: false }) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@/features/projects/hooks/use-create-project-from-prompt", () => ({ useCreateProjectFromPrompt: vi.fn() }));
vi.mock("@/features/showcase/hooks/use-remix", () => ({ authRedirectUrl: vi.fn() }));
vi.mock("@/components/project-cover", () => ({ ProjectCover: () => null }));

afterEach(() => vi.unstubAllEnvs());

it.each([["true", true], ["false", false], [undefined, false]])("shows the Expo card only while Expo is on: %s (#345)", (value, shown) => {
  vi.stubEnv("SHOW_EXPO_TEMPLATE", value);
  const html = renderToStaticMarkup(createElement(StarterTemplates, { title: "Templates", description: "" }));
  expect(html.includes(EXPO_TEMPLATE.title)).toBe(shown);
  for (const { title } of STARTER_TEMPLATES) expect(html).toContain(title);
});

it("asks for a phone app in words the agent's own check reads as one", () => {
  expect(wantsExpo(EXPO_TEMPLATE.prompt)).toBe(true);
});
