// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { TooltipProvider } from "@/components/ui/tooltip";
import { UserMenu } from "@/components/user-menu";

import { MAX_OWN_KEY_TOKENS_PER_RUN } from "../limits";
import { Bots, BotsView } from "./bots-view";
import type { BotView } from "./bot-row";

/** The bots page over fixture data: no backend, no routes. */
const harness = vi.hoisted(() => ({
  enabled: true as boolean | undefined,
  bots: [] as unknown[],
  running: 0,
  /** Run pages by their `before`; a missing one is still loading. */
  pages: new Map<number | undefined, unknown>(),
  keys: [] as unknown[],
  press: vi.fn(async (): Promise<string | null> => null),
  stop: vi.fn(async () => {}),
  stopAll: vi.fn(async () => {}),
  remove: vi.fn(async () => {}),
}));
const projects = [{ _id: "p1", name: "Field notes" }];

vi.mock("../hooks/use-bots", () => ({
  useBotsEnabled: () => harness.enabled,
  useBots: () => ({ projects, bots: harness.bots, truncated: false }),
  useBotRuns: (before?: number) => harness.pages.get(before),
  useRunningBotCount: () => harness.running,
  useCreateBot: () => vi.fn(),
  useUpdateBot: () => vi.fn(),
}));
vi.mock("../requests", () => ({
  createRunPress: () => harness.press,
  stopBotRun: harness.stop,
  stopAllBotRuns: harness.stopAll,
  deleteBot: harness.remove,
  requestError: async () => "",
}));
const platform = { models: [{ id: "auto", name: "Auto" }], defaultModelId: "auto", lockedModelIds: [], promoModelIds: [] };
vi.mock("@/features/ai-providers/hooks/use-ai-providers", () => ({
  useAiPreferences: () => undefined,
  useAiProviderKeys: () => harness.keys,
  usePlatformModels: () => platform,
  usePlatformModelsOrCatalog: () => platform,
}));
vi.mock("@/features/conversations/components/agent-model-select", () => ({ AgentModelSelect: () => null }));
vi.mock("./bot-picks", () => ({ CheckList: () => null, ProjectPicks: () => null }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
}));
vi.mock("convex/react", () => ({ useQuery: () => harness.enabled }));
vi.mock("@clerk/nextjs", async () => {
  const { createElement: h } = await import("react");
  type Props = { children?: React.ReactNode; label?: string; href?: string };
  const UserButton = ({ children }: Props) => h("div", null, children);
  UserButton.MenuItems = ({ children }: Props) => h("div", null, children);
  UserButton.Link = ({ label, href }: Props) => h("a", { href }, label);
  return { UserButton };
});

const bot = (fields: Partial<BotView> = {}) =>
  ({
    _id: "b1", _creationTime: 1, projectId: "p1", ownerId: "u1", name: "Tidy", mark: "hare",
    instructions: "Tidy up", model: { modelId: "auto" }, toolNames: [], skillKeys: [], connectionIds: [],
    creditsPerRun: 5, creditsPerDay: 40, enabled: true, consecutiveFailures: 0, updatedAt: 1, lastRun: null,
    ...fields,
  }) as unknown as BotView;
const run = (id: string, botName: string) => ({
  _id: id, _creationTime: 1, projectId: "p1", projectName: "Field notes", botName, mark: "hare", status: "running",
});

let host: HTMLDivElement;
let root: Root;
const draw = (element: React.ReactElement = createElement(Bots)) =>
  act(async () => root.render(createElement(TooltipProvider, null, element)));
/** Lets dialogs mount, unmount and hand focus on. */
const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 20)));
const button = (name: string) => {
  const found = [...document.querySelectorAll("button")].find(
    (element) => (element.getAttribute("aria-label") ?? element.textContent?.trim()) === name,
  );
  if (!found) throw new Error(`No button "${name}"`);
  return found;
};
const press = async (name: string) => {
  const target = button(name);
  await act(async () => {
    target.focus();
    target.click();
  });
  await settle();
};
const text = () => document.body.textContent ?? "";

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  Object.assign(harness, { enabled: true, bots: [bot()], running: 0, keys: [] });
  harness.pages = new Map([[undefined, { runs: [], olderThan: null }]]);
  harness.press.mockClear();
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

test("with bots off there is no page and no menu link", async () => {
  await draw(createElement(UserMenu, { avatarClassName: "size-7" }));
  expect(document.querySelector('a[href="/bots"]')).not.toBeNull();

  harness.enabled = false;
  await draw(createElement(UserMenu, { avatarClassName: "size-7" }));
  expect(document.querySelector('a[href="/bots"]')).toBeNull();
  expect(() => BotsView()).toThrow("NOT_FOUND");
});

test("a refused start shows its reason on the row", async () => {
  harness.press.mockResolvedValueOnce("This project already has a run in progress.");
  harness.bots = [bot({ lastRun: { runId: "r9", status: "completed", at: 1 } as BotView["lastRun"] })];
  await draw();
  await press("Run Tidy");
  expect(harness.press).toHaveBeenCalledWith("r9"); // the run that had ended before this press
  expect(document.querySelector('[role="alert"]')?.textContent).toBe("This project already has a run in progress.");
  expect(button("Try again: Tidy")).toBe(document.activeElement);
});

test("on the owner's own key the limit is told in tokens, not credits", async () => {
  const tokens = MAX_OWN_KEY_TOKENS_PER_RUN.toLocaleString("en-US");
  harness.bots = [bot({ model: { keyId: "k1", modelId: "m1" } as BotView["model"] })];
  await draw();
  expect(text()).toContain(`Limit: about ${tokens} tokens a run, on your own key`);
  expect(text()).not.toContain("credits a run");

  await press("Edit Tidy");
  expect(text()).toContain(`With your own key, a run stops at about ${tokens} tokens.`);
});

test("on credits the row says its numbers are limits", async () => {
  await draw();
  expect(text()).toContain("Limit: about 5 credits a run, 40 a day");
});

test.each([
  [{ keyId: "gone", modelId: "m1" }, "Deleted API key"],
  [{ modelId: "old-model" }, "Unavailable model: old-model"],
])("a model that is gone is named: %j", async (model, name) => {
  harness.bots = [bot({ model: model as BotView["model"] })];
  await draw();
  await press("Edit Tidy");
  const group = [...document.querySelectorAll("fieldset")].find(
    (element) => element.querySelector("legend")?.textContent === "Model",
  );
  expect(group?.textContent).toContain(name);
});

test("closing the editor hands focus back to what opened it", async () => {
  await draw();
  await press("Edit Tidy");
  expect(document.activeElement).not.toBe(button("Edit Tidy"));
  await press("Cancel");
  expect(document.activeElement).toBe(button("Edit Tidy"));
});

test("keeping the edits hands focus back into the editor", async () => {
  await draw();
  await press("Edit Tidy");
  await act(async () => document.getElementById("bot-enabled")?.click()); // something to discard
  await press("Cancel");
  await press("Keep editing");
  expect(document.activeElement).toBe(button("Cancel"));
});

test("when what opened the editor is gone, focus goes to the heading", async () => {
  await draw();
  await press("Edit Tidy");
  harness.bots = [];
  await draw();
  await press("Cancel");
  expect(document.activeElement).toBe(document.querySelector("h1"));
});

test("after deleting, focus goes to the heading", async () => {
  await draw();
  await press("Delete Tidy");
  await press("Delete bot");
  expect(harness.remove).toHaveBeenCalledWith("b1");
  expect(document.activeElement).toBe(document.querySelector("h1"));
});

test("after Stop all, focus goes to the heading", async () => {
  harness.running = 2;
  await draw();
  await press("Stop all");
  // The dialog's confirm button has the same name as its trigger.
  const confirm = [...document.querySelectorAll('[role="alertdialog"] button')].at(-1) as HTMLButtonElement;
  await act(async () => confirm.click());
  await settle();
  expect(harness.stopAll).toHaveBeenCalled();
  expect(document.activeElement).toBe(document.querySelector("h1"));
});

test("a screen reader hears runs start and end", async () => {
  await draw();
  const live = () => document.querySelector('[role="status"].sr-only');
  expect(live()?.textContent).toBe("");
  harness.running = 1;
  await draw();
  expect(live()?.textContent).toBe("1 bot run going");
  harness.running = 0;
  await draw();
  expect(live()?.textContent).toBe("No bot runs going");
});

test("Older and Newer keep the loaded page until the next one is in", async () => {
  harness.pages = new Map([[undefined, { runs: [run("r2", "Newest")], olderThan: 7 }]]);
  await draw();
  await press("Older");
  expect(text()).toContain("Newest");
  expect(document.activeElement).toBe(button("Older"));
  expect(button("Older").getAttribute("aria-disabled")).toBe("true");
  expect(button("Older").disabled).toBe(false);
  await press("Older"); // still loading: nothing more is asked for
  await press("Stop Newest");
  expect(harness.stop).toHaveBeenLastCalledWith("r2");

  harness.pages.set(7, { runs: [run("r1", "Oldest")], olderThan: null });
  await draw(); // the page arrives
  expect(text()).toContain("Oldest");
  expect(button("Older").disabled).toBe(false); // the last page: still focusable

  harness.pages.delete(undefined);
  await press("Newer");
  expect(document.activeElement).toBe(button("Newer"));
  expect(text()).toContain("Oldest");
});

test("a deleted bot's runs wear no bot's face", async () => {
  harness.pages = new Map([[undefined, { runs: [{ ...run("r1", "Gone"), mark: undefined }], olderThan: null }]]);
  await draw();
  const row = [...document.querySelectorAll("li")].find((li) => li.textContent?.includes("Gone"));
  expect(row?.querySelector(".lucide-bot")).not.toBeNull();
});

test("a run ended by a limit is told neutrally", async () => {
  harness.pages = new Map([
    [undefined, { runs: [{ ...run("r1", "Capped"), status: "stopped", stoppedBy: "limit" }], olderThan: null }],
  ]);
  await draw();
  expect(text()).toContain("Reached a limit");
});
