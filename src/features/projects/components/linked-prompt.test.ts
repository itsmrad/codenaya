// @vitest-environment happy-dom
import { act, createElement, type FunctionComponent } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { LandingPromptComposer } from "@/components/landing/landing-prompt-composer";
import { TooltipProvider } from "@/components/ui/tooltip";
import { PENDING_INTENT_KEY } from "@/lib/pending-intent";
import { MAX_LINKED_PROMPT_LENGTH, savePendingLinkedPrompt } from "../utils/linked-prompt";
import { PENDING_PROMPT_KEY } from "../utils/pending-prompt";
import { ProjectsView } from "./projects-view";

/** The real pages and composer; only the data and the sections around them are stand-ins. */
const page = vi.hoisted(() => ({ createProject: vi.fn(async () => true), push: vi.fn(), info: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast: { info: page.info, error: page.error, dismiss: vi.fn() } }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: page.push }) }));
vi.mock("../hooks/use-projects", () => ({ useProjects: () => [], useArchivedProjects: () => [] }));
vi.mock("../hooks/use-start-pictures", () => ({ useStartPictures: () => undefined }));
vi.mock("../hooks/use-dashboard-tab", () => ({ useDashboardTab: () => ["projects", vi.fn()] }));
vi.mock("../hooks/use-create-project-from-prompt", () => ({
  useCreateProjectFromPrompt: () => ({ createProject: page.createProject, isSubmitting: false }),
}));
vi.mock("@/features/conversations/hooks/use-agent-model", () => ({ useAgentModel: () => [{ modelId: "model" }, vi.fn()] }));
vi.mock("@/features/conversations/hooks/use-agent-tasks", () => ({ useSwarmEnabled: () => true }));
vi.mock("@/features/conversations/components/agent-model-select", () => ({ AgentModelSelect: () => null }));
vi.mock("@/features/conversations/components/enhance-prompt-button", () => ({ EnhancePromptButton: () => null }));
vi.mock("@/features/conversations/hooks/use-enhance-prompt", () => ({ useEnhancePrompt: () => ({ isEnhancing: false }) }));
vi.mock("@/features/conversations/components/low-credits-notice", () => ({ LowCreditsNotice: () => null }));
vi.mock("@/features/billing/components/free-limits-note", () => ({ FreeLimitsNote: () => null }));
vi.mock("@/features/showcase/components/community-rail", () => ({ CommunityRail: () => null }));
vi.mock("@/features/templates/components/starter-templates", () => ({ StarterTemplates: () => null }));
vi.mock("@/components/app-navbar", () => ({ DASHBOARD_COLUMN: "" }));
vi.mock("@/components/landing/landing-model-picker", () => ({ LandingModelPicker: () => null }));
vi.mock("./first-run-checklist", () => ({ FirstRunChecklist: () => null }));
vi.mock("./import-github-dialog", () => ({ ImportGithubDialog: () => null }));
vi.mock("./new-project-dialog", () => ({ NewProjectDialog: () => null }));
vi.mock("./projects-grid", () => ({ ProjectsGrid: () => null }));
vi.mock("./recent-chats", () => ({ RecentChats: () => null }));

let root: Root;
let host: HTMLElement;
const open = async (view: FunctionComponent, search = "") => {
  window.history.replaceState(null, "", `/${search}`);
  await act(async () => root.render(createElement(TooltipProvider, null, createElement(view))));
};
const box = () => host.querySelector("textarea")!.value;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const store = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => void store.set(key, value),
    removeItem: (key: string) => void store.delete(key),
  });
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

it("fills the dashboard's box, sends nothing, and leaves the rest of the address", async () => {
  await open(ProjectsView, "?tab=templates&prompt=Build%20a%20shop");
  expect(box()).toBe("Build a shop");
  expect(page.info).toHaveBeenCalledOnce();
  expect(page.createProject).not.toHaveBeenCalled();
  expect(window.location.search).toBe("?tab=templates");
});

it("fills the box after signing in, once, and sends nothing", async () => {
  savePendingLinkedPrompt("Build a shop");
  await open(ProjectsView);
  expect(box()).toBe("Build a shop");
  expect(page.createProject).not.toHaveBeenCalled();
  expect(localStorage.getItem(PENDING_INTENT_KEY)).toBeNull();
});

it("says when a link is too long, and leaves the box empty", async () => {
  await open(ProjectsView, `?prompt=${"a".repeat(MAX_LINKED_PROMPT_LENGTH + 1)}`);
  expect(box()).toBe("");
  expect(page.error).toHaveBeenCalledOnce();
});

it("fills the landing page's box and keeps the request for the dashboard, not as one that starts by itself", async () => {
  await open(LandingPromptComposer, "?prompt=Build%20a%20shop");
  expect(box()).toBe("Build a shop");
  expect(page.push).not.toHaveBeenCalled();
  expect(localStorage.getItem(PENDING_PROMPT_KEY)).toBeNull();
  expect(JSON.parse(localStorage.getItem(PENDING_INTENT_KEY)!)).toEqual({ kind: "prompt-link", prompt: "Build a shop" });
});

it("drops the kept request when the visitor starts it on the landing page", async () => {
  await open(LandingPromptComposer, "?prompt=Build%20a%20shop");
  await act(async () => host.querySelector<HTMLElement>('button[aria-label="Start"]')!.click());
  await act(async () => new Promise((resolve) => setTimeout(resolve)));
  expect(JSON.parse(localStorage.getItem(PENDING_PROMPT_KEY)!).value).toBe("Build a shop");
  expect(localStorage.getItem(PENDING_INTENT_KEY)).toBeNull();
});
