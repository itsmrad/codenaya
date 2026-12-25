// @vitest-environment happy-dom
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { TooltipProvider } from "@/components/ui/tooltip";
import { ProjectsView } from "./projects-view";

/** The real page and composer; only the data and the sections around them are stand-ins. */
const data = vi.hoisted(() => ({ projects: undefined as { _id: string }[] | undefined }));
vi.mock("../hooks/use-projects", () => ({ useProjects: () => data.projects, useArchivedProjects: () => [] }));
vi.mock("../hooks/use-start-pictures", () => ({ useStartPictures: () => undefined }));
vi.mock("../hooks/use-dashboard-tab", () => ({ useDashboardTab: () => ["projects", vi.fn()] }));
vi.mock("../hooks/use-create-project-from-prompt", () => ({
  useCreateProjectFromPrompt: () => ({ createProject: vi.fn(), isSubmitting: false }),
}));
vi.mock("@/features/conversations/hooks/use-agent-model", () => ({ useAgentModel: () => [{ modelId: "model" }, vi.fn()] }));
vi.mock("@/features/conversations/hooks/use-agent-tasks", () => ({ useSwarmEnabled: () => true }));
vi.mock("@/features/conversations/components/agent-model-select", () => ({ AgentModelSelect: () => null }));
vi.mock("@/features/conversations/components/enhance-prompt-button", () => ({ EnhancePromptButton: () => null }));
vi.mock("@/features/conversations/hooks/use-enhance-prompt", () => ({ useEnhancePrompt: () => ({ isEnhancing: false }) }));
vi.mock("@/features/conversations/components/low-credits-notice", () => ({ LowCreditsNotice: () => null }));
vi.mock("@/features/billing/components/free-limits-note", () => ({ FreeLimitsNote: () => null }));
vi.mock("@/features/showcase/components/community-rail", () => ({ CommunityRail: () => "[community]" }));
vi.mock("@/features/templates/components/starter-templates", () => ({ StarterTemplates: () => "[templates]" }));
vi.mock("@/components/app-navbar", () => ({ DASHBOARD_COLUMN: "" }));
vi.mock("./first-run-checklist", () => ({ FirstRunChecklist: () => "[checklist]" }));
vi.mock("./import-github-dialog", () => ({ ImportGithubDialog: () => null }));
vi.mock("./new-project-dialog", () => ({ NewProjectDialog: () => null }));
vi.mock("./projects-grid", () => ({ ProjectsGrid: ({ aside }: { aside?: ReactNode }) => createElement("div", null, "[projects]", aside) }));
vi.mock("./recent-chats", () => ({ RecentChats: () => null }));

let root: Root;
let host: HTMLElement;
const render = () => act(async () => root.render(createElement(TooltipProvider, null, createElement(ProjectsView))));

beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  data.projects = undefined;
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  await render();
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

it.each([
  ["a new user", []],
  ["a returning user", [{ _id: "p1" }]],
])("keeps what %s types before the projects arrive", async (_, projects) => {
  const textarea = host.querySelector("textarea")!;
  const plan = host.querySelector<HTMLElement>('[role="radio"][aria-label="Ask / Plan"]')!;
  await act(async () => {
    plan.click();
    textarea.focus();
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(textarea, "A pottery class page");
    textarea.dispatchEvent(new Event("input", { bubbles: true }));
  });

  data.projects = projects;
  await render();

  expect(host.querySelector("textarea")!.value).toBe("A pottery class page");
  expect(document.activeElement).toBe(host.querySelector("textarea"));
  expect(host.querySelector('[role="radio"][aria-label="Ask / Plan"]')!.getAttribute("aria-checked")).toBe("true");
});

it("opens on import, the setup steps, templates and community, and brings the search with the first project", async () => {
  data.projects = [];
  await render();
  const order = ["Import from GitHub", "[checklist]", "[templates]", "[community]"].map((part) => host.textContent!.indexOf(part));
  expect(order[0]).toBeGreaterThan(-1);
  expect(order).toEqual(order.toSorted((a, b) => a - b));
  expect(host.textContent).not.toMatch(/Find a project/);

  data.projects = [{ _id: "p1" }];
  await render();
  expect(host.textContent).toMatch(/Find a project.*\[projects\]\[checklist\]/);
});
