import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const data = vi.hoisted(() => ({ link: undefined as unknown, projects: [] as { _id: string; name: string }[] }));
vi.mock("next/server", () => ({ connection: async () => {} }));
vi.mock("convex/react", () => ({ useQuery: () => data.link, useMutation: () => vi.fn() }));
vi.mock("@/features/projects/hooks/use-projects", () => ({ useProjects: () => data.projects }));
vi.mock("@/features/settings/components/integrations-settings", () => ({ IntegrationsSettings: () => null }));

import IntegrationsSettingsPage from "@/app/settings/integrations/page";

const page = async () => renderToStaticMarkup(createElement("div", null, (await IntegrationsSettingsPage()) as ReactNode));
const LINK = { teamName: "acme", slackUserName: "ada", projectId: "p1", dailyLimit: 5 };

beforeEach(() => {
  vi.stubEnv("SLACK_SIGNING_SECRET", "secret");
  data.projects = [{ _id: "p1", name: "App" }];
});
afterEach(() => vi.unstubAllEnvs());

it("is not there until the operator sets the signing secret", async () => {
  data.link = null;
  vi.stubEnv("SLACK_SIGNING_SECRET", "");
  expect(await page()).not.toContain("Slack");
  vi.stubEnv("SLACK_SIGNING_SECRET", "secret");
  expect(await page()).toContain("Create code");
});

it("shows the connected account and its settings, and never the secret", async () => {
  data.link = LINK;
  const html = await page();
  expect(html).toMatch(/Connected as .*ada.* in .*acme/);
  expect(html).toContain("Each request opens a new chat there.");
  expect(html).not.toContain("Create code");
  expect(html).not.toContain("secret");
});

it("says that nothing starts while the project is missing or archived", async () => {
  data.link = { ...LINK, projectId: "gone" };
  expect(await page()).toContain("Nothing starts from Slack until you choose one.");
});
