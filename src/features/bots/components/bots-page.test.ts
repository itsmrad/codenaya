// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { toast } from "sonner";
import { afterEach, beforeEach, expect, onTestFinished, test, vi } from "vitest";

import { TooltipProvider } from "@/components/ui/tooltip";
import { UserMenu } from "@/components/user-menu";

import { MAX_OWN_KEY_TOKENS_PER_RUN, MISSES_TO_STOP_SCHEDULE } from "../limits";
import { BOT_REFUSALS, HANDOFF_ENDS } from "../refusals";
import { Bots, BotsView } from "./bots-view";
import type { BotView } from "./bot-row";

/** The bots page over fixture data: no backend, no routes. */
const harness = vi.hoisted(() => ({
  page: "on" as "on" | "off" | null,
  bots: [] as unknown[],
  running: 0,
  /** Run pages by their `before`; a missing one is still loading. */
  pages: new Map<number | undefined, unknown>(),
  keys: [] as unknown[],
  press: vi.fn<(endedRunId?: string) => Promise<string | null>>(async () => null),
  pressTry: vi.fn<(endedRunId?: string) => Promise<string | null>>(async () => null),
  create: vi.fn<(args: unknown) => Promise<string>>(async () => "new-bot"),
  update: vi.fn<(args: unknown) => Promise<null>>(async () => null),
  setSchedule: vi.fn<(args: unknown) => Promise<null>>(async () => null),
  clearNotes: vi.fn<(args: unknown) => Promise<null>>(async () => null),
  closeSuggestion: vi.fn<(args: unknown) => Promise<null>>(async () => null),
  createConversation: vi.fn<(args: unknown) => Promise<string>>(async () => "c-new"),
  hook: { hook: null, events: [] } as { hook: unknown; events: unknown[] },
  makeSecret: vi.fn<(botId: string, kind: string) => Promise<string>>(async () => "cnb_new"),
  removeHook: vi.fn<(args: unknown) => Promise<null>>(async () => null),
  stop: vi.fn(async () => {}),
  stopChain: vi.fn(async () => {}),
  stopAll: vi.fn(async () => {}),
  remove: vi.fn(async () => {}),
}));
const projects = [{ _id: "p1", name: "Field notes" }];

vi.mock("../hooks/use-bots", () => ({
  useBotsPage: () => harness.page,
  useBotsOff: () => harness.page === "off",
  useBots: () => ({ projects, bots: harness.bots, truncated: false }),
  useBotRuns: (before?: number) => harness.pages.get(before),
  useRunningBotCount: () => harness.running,
  useCreateBot: () => harness.create,
  useUpdateBot: () => harness.update,
  useSetBotSchedule: () => harness.setSchedule,
  useClearBotNotes: () => harness.clearNotes,
  useCloseSuggestion: () => harness.closeSuggestion,
  useBotEvents: () => harness.hook,
  useRemoveBotHook: () => harness.removeHook,
}));
vi.mock("./bot-pipelines", () => ({ Pipelines: () => null }));
vi.mock("@/features/conversations/hooks/use-conversations", () => ({ useCreateConversation: () => harness.createConversation }));
vi.mock("../requests", () => ({
  createRunPress: (_id: string, _newId: unknown, trial?: boolean) => (trial ? harness.pressTry : harness.press),
  stopBotRun: harness.stop,
  stopBotChain: harness.stopChain,
  stopAllBotRuns: harness.stopAll,
  deleteBot: harness.remove,
  makeHookSecret: harness.makeSecret,
  requestError: async () => "",
}));
const platform = vi.hoisted(() => ({
  current: undefined as undefined | { models: { id: string; name: string }[]; defaultModelId: string; lockedModelIds: string[] },
}));
const catalog = { models: [{ id: "auto", name: "Auto" }], defaultModelId: "auto", lockedModelIds: ["locked"], promoModelIds: [] };
vi.mock("@/features/ai-providers/hooks/use-ai-providers", () => ({
  useAiPreferences: () => undefined,
  useAiProviderKeys: () => harness.keys,
  usePlatformModels: () => platform.current,
  usePlatformModelsOrCatalog: () => platform.current ?? catalog,
}));
vi.mock("@/features/conversations/components/agent-model-select", () => ({ AgentModelSelect: () => null }));
// The hand-off picks are real; the others need their own queries.
vi.mock("./bot-picks", async (original) => ({
  ...(await original<typeof import("./bot-picks")>()),
  ProjectPicks: () => null,
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
const router = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => router,
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
}));
vi.mock("convex/react", () => ({ useQuery: () => harness.page }));
vi.mock("@clerk/nextjs", async () => {
  const { createElement: h } = await import("react");
  type Props = { children?: React.ReactNode; label?: string; href?: string };
  const UserButton = ({ children }: Props) => h("div", null, children);
  UserButton.MenuItems = ({ children }: Props) => h("div", null, children);
  UserButton.Link = ({ label, href }: Props) => h("a", { href }, label);
  UserButton.Action = function Action() {
    return null;
  };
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
/** The dialog's confirm button has the same name as its trigger. */
const confirmStopAll = () => [...document.querySelectorAll('[role="alertdialog"] button')].at(-1) as HTMLButtonElement;
const text = () => document.body.textContent ?? "";

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  Object.assign(harness, { page: "on", bots: [bot()], running: 0, keys: [] });
  platform.current = catalog;
  harness.pages = new Map([[undefined, { runs: [], olderThan: null }]]);
  vi.clearAllMocks();
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

test("a run's chat opens in its project", async () => {
  const { useChatStore } = await import("@/features/conversations/store/use-chat-store");
  harness.pages.set(undefined, {
    runs: [{ ...run("r1", "Tidy"), status: "completed", conversationId: "c9" }, { ...run("r2", "Unstarted"), status: "failed" }],
    olderThan: null,
  });
  await draw();
  await press("Open the chat of Tidy");
  expect(useChatStore.getState().selectedConversations.p1).toBe("c9");
  expect(router.push).toHaveBeenCalledWith("/projects/p1");
  // It never got one.
  expect(() => button("Open the chat of Unstarted")).toThrow();
});

test("without a page there is no menu link either", async () => {
  await draw(createElement(UserMenu, { avatarClassName: "size-7" }));
  expect(document.querySelector('a[href="/bots"]')).not.toBeNull();

  harness.page = null;
  await draw(createElement(UserMenu, { avatarClassName: "size-7" }));
  expect(document.querySelector('a[href="/bots"]')).toBeNull();
  expect(() => BotsView()).toThrow("NOT_FOUND");
});

/** What the element is described by, as a screen reader is told it. */
const described = (name: string) =>
  document.getElementById(button(name).getAttribute("aria-describedby") ?? "")?.textContent;

test("switched off, the page stays: it says why nothing starts and stopping, editing and deleting work", async () => {
  Object.assign(harness, { page: "off", running: 1 });
  harness.pages = new Map([
    [undefined, {
      runs: [run("r1", "Going"), { ...run("r2", "Sending"), status: "completed", handoff }],
      olderThan: null,
    }],
  ]);
  await draw(createElement(UserMenu, { avatarClassName: "size-7" }));
  expect(document.querySelector('a[href="/bots"]')).not.toBeNull();

  await draw(createElement(BotsView));
  for (const name of ["New bot", "Run Tidy"]) {
    expect(described(name)).toContain("Bots are turned off. Nothing new will start.");
    expect(button(name).getAttribute("aria-disabled")).toBe("true");
    expect(button(name).disabled).toBe(false); // a keyboard can reach it and hear why
    await press(name);
  }
  expect(harness.press).not.toHaveBeenCalled();
  expect(document.querySelector('[role="dialog"]')).toBeNull();

  await press("Stop Going");
  expect(harness.stop).toHaveBeenCalledWith("r1");
  await press("Stop chain: Sending");
  expect(harness.stopChain).toHaveBeenCalledWith("r2");
  await press("Stop all");
  await act(async () => confirmStopAll().click());
  await settle();
  expect(harness.stopAll).toHaveBeenCalled();
  await press("Edit Tidy");
  await type("bot-name", "Tidier");
  await press("Save changes");
  expect(harness.update).toHaveBeenCalledWith({ botId: "b1", name: "Tidier" });
  await press("Delete Tidy");
  await press("Delete bot");
  expect(harness.remove).toHaveBeenCalledWith("b1");
});

test("switched off, nothing on the page promises a start", async () => {
  harness.page = "off";
  harness.bots = [scheduled({}, { lastRun: null })];
  harness.pages = new Map([
    [undefined, {
      runs: [
        { ...run("r1", "First"), handoff },
        { ...run("r2", "Second"), status: "completed", handoff },
        { ...run("r3", "Third"), status: "completed", handoff: { ...handoff, status: "refused", reason: BOT_REFUSALS.bots_off } },
      ],
      olderThan: null,
    }],
  ]);
  await draw();
  expect(text()).toContain("Scheduled, but bots are turned off, so nothing starts.");
  expect(text()).not.toContain("Next start");
  for (const name of ["First", "Second"]) {
    expect(runRow(name)?.textContent).toContain("Review won't start while bots are turned off.");
  }
  expect(runRow("Third")?.textContent).not.toContain("try Run");

  await press("Edit Tidy");
  const dialog = () => document.querySelector('[role="dialog"]')?.textContent;
  expect(dialog()).toContain("Bots are turned off, so nothing starts.");
  expect(dialog()).not.toContain("Next start");
  expect(dialog()).not.toContain("it can be run");

  harness.pages = new Map([[undefined, { runs: [], olderThan: null }]]);
  await draw();
  expect(text()).not.toContain("Press Run");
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

test("Try starts a trial and says where its answer is", async () => {
  await draw();
  await press("Try Tidy without changing anything");
  expect(harness.pressTry).toHaveBeenCalledTimes(1);
  expect(harness.press).not.toHaveBeenCalled();
  expect(toast.success).toHaveBeenCalledWith(expect.stringContaining("only reads files"));
});

test("a run says that it was a trial, or that there was nothing to report", async () => {
  harness.pages.set(undefined, {
    runs: [
      { ...run("r1", "Tidy"), status: "completed", startedAt: 1, endedAt: 5_000, trial: true },
      { ...run("r2", "Tidy"), status: "completed", startedAt: 1, endedAt: 5_000, nothingToReport: true },
    ],
    olderThan: null,
  });
  await draw();
  expect(text()).toContain("Trial, changes nothing");
  expect(text()).toContain("Nothing to report");
});

test("on the owner's own key the limit is told in tokens, not credits", async () => {
  const tokens = MAX_OWN_KEY_TOKENS_PER_RUN.toLocaleString("en-US");
  harness.bots = [bot({ model: { keyId: "k1", modelId: "m1" } as BotView["model"] })];
  await draw();
  expect(text()).toContain(`Limit: about ${tokens} tokens a run, on your own key`);
  expect(text()).not.toContain("credits a run");

  await press("Edit Tidy");
  expect(text()).toContain(`With your own key, a run stops at about ${tokens} tokens.`);
  expect(text()).toContain("how many runs a day it gets, 20 at most");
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
  const group = modelGroup();
  expect(group?.textContent).toContain(name);
  // Told to a screen reader on the group, since the picker itself has no value to read.
  expect(document.getElementById(group?.getAttribute("aria-describedby") ?? "")?.textContent).toContain(name);
});

const modelGroup = () =>
  [...document.querySelectorAll("fieldset")].find((element) => element.querySelector("legend")?.textContent === "Model");

test.each([
  ["a locked model, which the picker explains", { modelId: "locked" }, {}],
  ["Auto, even when the list leaves it out", { modelId: "auto" }, { platform: { ...catalog, models: [{ id: "other", name: "Other" }], defaultModelId: "other" } }],
  ["a list still loading", { modelId: "old-model" }, { platform: undefined }],
  ["keys still loading", { keyId: "k1", modelId: "m1" }, { keys: undefined }],
])("no model is called gone for %s", async (_name, model, state: { platform?: typeof catalog; keys?: unknown }) => {
  if ("platform" in state) platform.current = state.platform;
  if ("keys" in state) harness.keys = state.keys as unknown[];
  harness.bots = [bot({ model: model as BotView["model"] })];
  await draw();
  await press("Edit Tidy");
  expect(modelGroup()?.textContent).not.toContain("Unavailable model");
  expect(modelGroup()?.getAttribute("aria-describedby")).toBeNull();
});

test("a running last run is not passed to the press as an ended one", async () => {
  harness.bots = [bot({ lastRun: { runId: "r9", status: "running", at: 1 } as BotView["lastRun"] })];
  await draw();
  await press("Run Tidy");
  expect(harness.press).toHaveBeenCalledWith(undefined);
});

test("cancelling a delete or Stop all hands focus back to its button", async () => {
  harness.running = 1;
  await draw();
  await press("Delete Tidy");
  await press("Cancel");
  expect(document.activeElement).toBe(button("Delete Tidy"));
  await press("Stop all");
  await press("Keep running");
  expect(document.activeElement).toBe(button("Stop all"));
});

test("a failed delete or Stop all leaves focus where the action is", async () => {
  harness.running = 1;
  harness.remove.mockRejectedValueOnce(new Error("no"));
  harness.stopAll.mockRejectedValueOnce(new Error("no"));
  await draw();
  await press("Delete Tidy");
  await press("Delete bot");
  expect(document.activeElement).toBe(button("Delete Tidy"));
  await press("Stop all");
  await act(async () => confirmStopAll().click());
  await settle();
  expect(document.activeElement).toBe(button("Stop all"));
});

test("a dialog whose bot or runs vanish leaves focus on the heading", async () => {
  await draw();
  await press("Delete Tidy");
  harness.bots = [];
  await draw();
  await settle();
  expect(document.activeElement).toBe(document.querySelector("h1"));

  harness.running = 1;
  await draw();
  await press("Stop all");
  harness.running = 0;
  await draw();
  await settle();
  expect(document.activeElement).toBe(document.querySelector("h1"));
});

test("discarding the edits hands focus back to what opened the editor", async () => {
  await draw();
  await press("Edit Tidy");
  await act(async () => document.getElementById("bot-enabled")?.click());
  await press("Cancel");
  await press("Discard");
  expect(document.activeElement).toBe(button("Edit Tidy"));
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

test("an answer that comes after the dialog closed moves focus too", async () => {
  let answer = () => {};
  harness.remove.mockImplementationOnce(() => new Promise<void>((resolve) => (answer = resolve)));
  await draw();
  await press("Delete Tidy");
  await press("Delete bot");
  expect(document.activeElement).toBe(button("Delete Tidy"));
  await act(async () => answer());
  expect(document.activeElement).toBe(document.querySelector("h1"));
});

test("after Stop all, focus goes to the heading", async () => {
  harness.running = 2;
  await draw();
  await press("Stop all");
  await act(async () => confirmStopAll().click());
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

/** Types into a field the way React hears it. */
const type = (id: string, value: string) =>
  act(async () => {
    const input = document.getElementById(id) as HTMLInputElement;
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), "value")?.set?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
const flipSchedule = () => act(async () => document.getElementById("bot-schedule")?.click());
/** 03:30 UTC is 09:00 in Kolkata: a time told on the wrong clock shows. */
const at = Date.UTC(2026, 11, 25, 3, 30);
const schedule = { every: "day", time: "09:00", timeZone: "Asia/Kolkata", misses: 0, nextRunAt: at };
const scheduled = (changes: object = {}, fields: Partial<BotView> = {}) =>
  bot({ schedule: { ...schedule, ...changes } as BotView["schedule"], ...fields });

test("a row shows the next start on the schedule's own clock", async () => {
  harness.bots = [scheduled()];
  await draw();
  expect(text()).toMatch(/Next start: Fri,? 25 Dec,? 09:00 \(Asia\/Kolkata\)/);
});

test("a bot that is off shows that nothing starts, not a next start", async () => {
  harness.bots = [scheduled({}, { enabled: false })];
  await draw();
  expect(text()).toContain("Scheduled, but the bot is off, so nothing starts.");
  expect(text()).not.toContain("Next start");
});

test("a row says why the schedule switched itself off, once, with when", async () => {
  const reason = "That key no longer works.";
  harness.bots = [scheduled({ nextRunAt: undefined, offReason: reason, lastSkip: { at, reason } }, { enabled: false })];
  await draw();
  expect(text()).toMatch(/Schedule switched itself off on Fri,? 25 Dec,? 09:00: That key no longer works\./);
  expect(text()).toContain("Switching the bot on doesn't switch the schedule on");
  expect(text().split(reason)).toHaveLength(2);
});

test("a row shows the last skipped time and why", async () => {
  harness.bots = [scheduled({ lastSkip: { at, reason: "This project already had a run going." } })];
  await draw();
  expect(text()).toMatch(/Last skipped Fri,? 25 Dec,? 09:00: This project already had a run going\./);
  expect(text()).toContain("Next start");
});

test("a schedule the owner switched off says nothing on the row", async () => {
  harness.bots = [scheduled({ nextRunAt: undefined, lastSkip: { at, reason: "Old news" } })];
  await draw();
  expect(text()).not.toContain("Old news");
  expect(text()).not.toContain("Next start");
});

test("runs started by a schedule are marked", async () => {
  harness.pages = new Map([
    [undefined, { runs: [{ ...run("r2", "Timed"), trigger: "schedule" }, { ...run("r1", "Byhand"), trigger: "manual" }], olderThan: null }],
  ]);
  await draw();
  const row = (name: string) => [...document.querySelectorAll("li")].find((li) => li.textContent?.includes(name));
  expect(row("Timed")?.textContent).toContain("Scheduled");
  expect(row("Byhand")?.textContent).not.toContain("Scheduled");
});

test("switching a schedule on says what it costs and saves it apart from the bot", async () => {
  await draw();
  await press("Edit Tidy");
  expect(text()).not.toContain("with nobody watching");
  await flipSchedule();
  expect(text()).toContain("spends your credits with nobody watching");
  expect(text()).toContain("each run ends at about 5 credits; it runs at most 20 times a UTC day");
  expect(text()).toContain(
    "switches off after 3 scheduled runs in a row that fail or reach a limit. Runs you stop and skipped times don't count.",
  );
  expect(text()).toContain("Next start:");
  await press("Save changes");
  expect(harness.setSchedule).toHaveBeenCalledWith({
    botId: "b1",
    on: true,
    schedule: { every: "day", time: "09:00", timeZone: new Intl.DateTimeFormat().resolvedOptions().timeZone },
  });
  expect(harness.update).not.toHaveBeenCalled(); // nothing about the bot changed
});

test("an untouched schedule is not saved again", async () => {
  harness.bots = [scheduled()];
  await draw();
  await press("Edit Tidy");
  await type("bot-name", "Tidier");
  await press("Save changes");
  expect(harness.update).toHaveBeenCalledWith({ botId: "b1", name: "Tidier" });
  expect(harness.setSchedule).not.toHaveBeenCalled();
});

test("a time the server would refuse saves nothing", async () => {
  await draw();
  await press("Edit Tidy");
  await flipSchedule();
  await type("schedule-time", "");
  await press("Save changes");
  expect(text()).toContain("The time must look like 09:30");
  expect(harness.setSchedule).not.toHaveBeenCalled();
});

test("when only the schedule fails to save, the owner is told and saving again makes no second bot", async () => {
  harness.setSchedule.mockRejectedValueOnce(new Error("offline"));
  await draw();
  await press("New bot");
  await type("bot-name", "Nightly");
  await type("bot-instructions", "Tidy up");
  await type("bot-creditsPerRun", "5");
  await type("bot-creditsPerDay", "40");
  await flipSchedule();
  await press("Create bot");
  expect(text()).toContain("The bot is saved, but its schedule isn't.");

  await press("Save changes");
  expect(harness.create).toHaveBeenCalledOnce();
  expect(harness.update).not.toHaveBeenCalled();
  expect(harness.setSchedule).toHaveBeenLastCalledWith(expect.objectContaining({ botId: "new-bot", on: true }));
  expect(document.querySelector('[role="dialog"]')).toBeNull();
});

const scheduleSwitch = () => document.getElementById("bot-schedule")?.getAttribute("aria-checked");
const offReason = "3 scheduled runs in a row didn't finish.";
const openThenSwitchedOff = async () => {
  harness.bots = [scheduled()];
  await draw();
  await press("Edit Tidy");
  await type("bot-name", "Tidier");
  await type("schedule-time", "10:00");
  harness.bots = [scheduled({ nextRunAt: undefined, offReason })];
  await draw();
};

test("a schedule that switches itself off while the editor is open is not switched on by saving", async () => {
  await openThenSwitchedOff();
  expect(scheduleSwitch()).toBe("false");
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain(`switched itself off: ${offReason}`);
  await press("Save changes");
  expect(harness.update).toHaveBeenCalledWith({ botId: "b1", name: "Tidier" });
  expect(harness.setSchedule).not.toHaveBeenCalled();
});

test("switching it on again after seeing that keeps the owner's new time", async () => {
  await openThenSwitchedOff();
  await flipSchedule();
  await press("Save changes");
  expect(harness.setSchedule).toHaveBeenCalledWith({
    botId: "b1",
    on: true,
    schedule: { every: "day", time: "10:00", timeZone: "Asia/Kolkata" },
  });
});

test("a schedule switched on elsewhere comes into the open editor with its own times", async () => {
  harness.bots = [scheduled({ nextRunAt: undefined })];
  await draw();
  await press("Edit Tidy");
  harness.bots = [scheduled({ time: "18:00" })];
  await draw();
  expect(scheduleSwitch()).toBe("true");
  expect((document.getElementById("schedule-time") as HTMLInputElement).value).toBe("18:00");
  await type("bot-name", "Tidier");
  await press("Save changes");
  expect(harness.setSchedule).not.toHaveBeenCalled();
});

test("the next start preview counts from the last change of the schedule, not from opening", async () => {
  const clock = vi.spyOn(Date, "now").mockReturnValue(Date.UTC(2026, 11, 25, 7, 0));
  onTestFinished(() => clock.mockRestore());
  harness.bots = [scheduled({ timeZone: "UTC", time: "07:15", nextRunAt: undefined })];
  await draw();
  await press("Edit Tidy");
  await flipSchedule();
  expect(text()).toMatch(/Next start: Fri,? 25 Dec,? 07:15/);
  clock.mockReturnValue(Date.UTC(2026, 11, 25, 7, 20));
  await type("schedule-time", "07:16");
  expect(text()).toMatch(/Next start: Sat,? 26 Dec,? 07:16/);
});

test("UTC can always be picked as the time zone", async () => {
  harness.bots = [scheduled()];
  await draw();
  await press("Edit Tidy");
  const zones = [...(document.getElementById("schedule-zone") as HTMLSelectElement).options].map((o) => o.value);
  expect(zones.filter((zone) => zone === "UTC")).toHaveLength(1);
});

const other = (id: string, name: string, fields: Partial<BotView> = {}) =>
  bot({ _id: id as BotView["_id"], name, ...fields });
/** The tick box of the bot named `name` in the editor. */
const pick = (name: string) =>
  [...document.querySelectorAll("label")]
    .find((label) => label.textContent?.startsWith(name))
    ?.querySelector<HTMLButtonElement>('[role="checkbox"]');

test("the editor offers the project's other bots and leaves deleted ones out of the save", async () => {
  harness.bots = [
    bot({ handoffBotIds: ["deleted"] as unknown as BotView["handoffBotIds"] }),
    other("b2", "Review"),
    other("b3", "Elsewhere", { projectId: "p2" as BotView["projectId"] }),
    other("b4", "Sleeper", { enabled: false }),
    other("b5", "Stuck", { handoffMisses: MISSES_TO_STOP_SCHEDULE }),
  ];
  await draw();
  await press("Edit Tidy");
  expect(pick("Tidy")).toBeUndefined();
  expect(pick("Elsewhere")).toBeUndefined();
  expect(pick("Sleeper")?.parentElement?.textContent).toContain("Off: it gets no work");
  expect(pick("Stuck")?.parentElement?.textContent).toContain("Paused");
  await act(async () => pick("Review")?.click());
  await press("Save changes");
  expect(harness.update).toHaveBeenCalledWith({ botId: "b1", handoffBotIds: ["b2"] });
});

test("a paused bot says why and can be allowed again without changing it", async () => {
  harness.bots = [bot({ handoffMisses: MISSES_TO_STOP_SCHEDULE })];
  await draw();
  expect(text()).toContain("Other bots can't hand work to this one");
  // The text kept on the run that asked names this button.
  expect(BOT_REFUSALS.handoff_paused).toContain("Allow hand-offs again");
  await press("Allow hand-offs again: Tidy");
  expect(harness.update).toHaveBeenCalledWith({ botId: "b1" });
  expect(document.activeElement).toBe(button("Run Tidy"));
});

test("a bot that isn't paused says nothing about it", async () => {
  harness.bots = [bot({ handoffMisses: MISSES_TO_STOP_SCHEDULE - 1 })];
  await draw();
  expect(text()).not.toContain("Allow hand-offs again");
});

const handoff = { botId: "b2", botName: "Review", brief: "Check <b>form.ts</b>", status: "waiting" };
const showRuns = async (...runs: object[]) => {
  harness.pages = new Map([[undefined, { runs, olderThan: null }]]);
  await draw();
};
const runRow = (name: string) => [...document.querySelectorAll("li")].find((li) => li.textContent?.includes(name));

test("a handed-over run says which bot sent it", async () => {
  await showRuns({ ...run("r2", "Second"), trigger: "handoff", sentBy: "Tidy" });
  expect(runRow("Second")?.textContent).toContain("Handed over by Tidy");
});

test("the run that asked shows why nothing started, and the brief as plain text", async () => {
  await showRuns({
    ...run("r1", "First"),
    status: "completed",
    handoff: { ...handoff, status: "refused", reason: BOT_REFUSALS.daily_runs },
  });
  const row = runRow("First");
  expect(row?.textContent).toContain(`Review didn't start. ${BOT_REFUSALS.daily_runs}`);
  // Run is refused too for some reasons, such as this one, so it isn't promised.
  expect(row?.textContent).toContain("You can try Run on that bot, but the same reason may stop it.");
  expect(row?.textContent).not.toContain("To run it anyway");
  expect(row?.querySelector("details")?.textContent).toContain(handoff.brief);
  expect(row?.querySelector("b")).toBeNull();
  expect(row?.textContent).not.toContain("Stop chain");
});

test("only a reason that also stops a run by hand is said to", async () => {
  // What `admitBotRun` checks without a parent run, and a failed start whose cause isn't known.
  const stopsByHand: string[] = [
    BOT_REFUSALS.bots_off, BOT_REFUSALS.bot_disabled, BOT_REFUSALS.project_archived, BOT_REFUSALS.project_importing, BOT_REFUSALS.owner_busy, BOT_REFUSALS.project_busy,
    BOT_REFUSALS.daily_runs, BOT_REFUSALS.daily_credits, HANDOFF_ENDS.unstarted,
    "The API key this bot runs on was deleted. Pick another model or key for this bot.",
  ];
  const all = [...Object.values(BOT_REFUSALS), ...Object.values(HANDOFF_ENDS), "This account is on hold, so its bots don't start by themselves.", stopsByHand.at(-1)!];
  for (const reason of new Set(all)) {
    if (reason === HANDOFF_ENDS.deleted) continue;
    await showRuns({ ...run("r1", "First"), status: "completed", handoff: { ...handoff, status: "refused", reason } });
    const note = runRow("First")?.textContent;
    expect(note).toContain(
      stopsByHand.includes(reason)
        ? "You can try Run on that bot, but the same reason may stop it."
        : "You can try Run on that bot.",
    );
    expect(note).toContain("A run by hand doesn't get the brief below.");
  }
});

test("no run by hand is offered for a bot that was deleted", async () => {
  await showRuns({
    ...run("r1", "First"),
    status: "completed",
    handoff: { ...handoff, status: "refused", reason: HANDOFF_ENDS.deleted },
  });
  expect(runRow("First")?.textContent).toContain(HANDOFF_ENDS.deleted);
  expect(runRow("First")?.textContent).not.toContain("try Run");
});

test("a completed run whose hand-off waits offers Stop chain", async () => {
  await showRuns({ ...run("r1", "First"), status: "completed", handoff });
  expect(text()).toContain("About to start Review.");
  await press("Stop chain: First");
  expect(harness.stopChain).toHaveBeenCalledWith("r1");
  expect(harness.stop).not.toHaveBeenCalled();
  expect(document.activeElement).toBe(runRow("First"));
});

test.each([
  ["running", "waiting", "Will hand work to Review when this run finishes."],
  ["completed", "started", "Handed work to Review."],
])("a %s run with a %s hand-off says so", async (status, state, line) => {
  await showRuns({ ...run("r1", "First"), status, handoff: { ...handoff, status: state } });
  expect(text()).toContain(line);
  expect(text()).not.toContain("Stop chain");
});

test("a schedule switched on elsewhere doesn't bring back a change the owner had undone", async () => {
  harness.bots = [scheduled({ nextRunAt: undefined })];
  await draw();
  await press("Edit Tidy");
  await flipSchedule();
  await type("schedule-time", "10:00");
  await flipSchedule(); // off again: nothing is unsaved
  harness.bots = [scheduled({ time: "09:00" })];
  await draw();
  expect((document.getElementById("schedule-time") as HTMLInputElement).value).toBe("09:00");
});

// The failures that pause a bot also switch it off, and allowing hand-offs doesn't switch it on.
const pausedAndOff = { handoffMisses: MISSES_TO_STOP_SCHEDULE, enabled: false };

test("allowing hand-offs to a bot that is off says it still has to be switched on", async () => {
  harness.bots = [bot(pausedAndOff)];
  await draw();
  await press("Allow hand-offs again: Tidy");
  expect(toast.success).toHaveBeenCalledWith(
    "Hand-offs to Tidy are allowed again. Switch it on before other bots can hand work to it.",
  );
});

test("the editor's note on a paused bot that is off names both", async () => {
  harness.bots = [bot(), other("b2", "Stuck", pausedAndOff)];
  await draw();
  await press("Edit Tidy");
  expect(pick("Stuck")?.parentElement?.textContent).toContain(
    "Paused and off: it gets no work until you allow hand-offs again and switch it on",
  );
});

const never = () => new Promise<never>(() => {});

test.each([
  ["Stop", "Stop First", { status: "running" }, harness.stop],
  ["Stop chain", "Stop chain: First", { status: "completed", handoff }, harness.stopChain],
])("a second press on %s while the first is open sends nothing", async (_name, label, fields, send) => {
  send.mockImplementationOnce(never);
  await showRuns({ ...run("r1", "First"), ...fields });
  await press(label);
  await press(label);
  expect(send).toHaveBeenCalledOnce();
});

test("a second press on Allow hand-offs again while the first is open sends nothing", async () => {
  harness.update.mockImplementationOnce(never);
  harness.bots = [bot({ handoffMisses: MISSES_TO_STOP_SCHEDULE })];
  await draw();
  await press("Allow hand-offs again: Tidy");
  await press("Allow hand-offs again: Tidy");
  expect(harness.update).toHaveBeenCalledOnce();
});

const templateCard = (name: string) =>
  [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button[aria-pressed]')].find((element) =>
    element.textContent?.startsWith(name),
  )!;
const choose = (name: string) => act(async () => templateCard(name).click());
const value = (id: string) => (document.getElementById(id) as HTMLInputElement).value;
const ticked = () => document.querySelectorAll('[role="checkbox"][aria-checked="true"]').length;

test("a ready-made bot fills the form, ticks nothing by itself and saves only on Create", async () => {
  await draw();
  await press("New bot");

  await choose("Build check");
  await choose("Spelling check"); // one ready-made bot replaces another
  expect(value("bot-name")).toBe("Spelling check");
  expect(value("bot-instructions")).toContain("spelling");
  expect(value("schedule-time")).toBe("09:00");
  expect(scheduleSwitch()).toBe("true");
  expect(ticked()).toBe(0);
  expect(harness.create).not.toHaveBeenCalled();

  await press("Tick these");
  await type("bot-creditsPerRun", "5");
  await type("bot-creditsPerDay", "40");
  await press("Create bot");
  expect(harness.create).toHaveBeenCalledWith(
    expect.objectContaining({ name: "Spelling check", toolNames: ["listFiles", "readFiles", "searchFiles", "editFile"] }),
  );
  expect(harness.setSchedule).toHaveBeenCalledWith(
    expect.objectContaining({ on: true, schedule: expect.objectContaining({ every: "week", weekday: 3 }) }),
  );
});

test("a ready-made bot can't replace text the owner wrote, and isn't offered for a saved bot", async () => {
  await draw();
  await press("Edit Tidy");
  expect(text()).not.toContain("Start from a ready-made bot");
  await press("Cancel");
  await press("New bot");
  await type("bot-instructions", "My own job");
  const picks = [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button[aria-pressed]')];
  expect(picks).toHaveLength(4);
  expect(picks.every((element) => element.disabled)).toBe(true);
  expect(text()).toContain("Clear the name and instructions to pick one.");
});

test("another pick keeps the schedule the owner set", async () => {
  await draw();
  await press("New bot");
  await choose("Build check");
  await type("schedule-time", "06:30");
  await choose("Build check");
  expect(value("schedule-time")).toBe("06:30");
  await choose("Spelling check");
  expect(value("schedule-time")).toBe("06:30");

  await press("Cancel");
  await press("Discard");
  await press("New bot");
  await flipSchedule();
  await type("schedule-time", "06:30");
  await choose("Build check");
  expect(value("schedule-time")).toBe("06:30");
});

test("another pick unticks what Tick these added, not what the owner ticked", async () => {
  await draw();
  await press("New bot");
  await act(async () => document.querySelector<HTMLElement>('[role="dialog"] [role="checkbox"]')?.click()); // List files
  await choose("Build check");
  await press("Tick these");
  expect(ticked()).toBe(5);
  await choose("Build check");
  expect(ticked()).toBe(5);
  await choose("Spelling check"); // needs no Write files
  expect(ticked()).toBe(4);
});

test("the next start after a pick counts from the pick, not from when the dialog opened", async () => {
  const clock = vi.spyOn(Date, "now").mockReturnValue(new Date(2026, 11, 24, 7, 58).getTime());
  onTestFinished(() => clock.mockRestore());
  await draw();
  await press("New bot");
  const pickedAt = new Date(2026, 11, 24, 8, 1);
  clock.mockReturnValue(pickedAt.getTime());
  await choose("Build check"); // 08:00 has passed today
  const next = document.querySelector('[role="dialog"] time')?.getAttribute("datetime") ?? "";
  expect(Date.parse(next)).toBeGreaterThan(pickedAt.getTime());
});

test("the owner reads a bot's notes as plain text and clears them", async () => {
  await draw();
  expect(() => button("Notes of Tidy")).toThrow();

  // Unticked since, so the button goes with the notes.
  harness.bots = [bot({ notes: "Reported <b>a.ts</b>" })];
  await draw();
  await press("Notes of Tidy");
  expect(text()).toContain("Reported <b>a.ts</b>");
  harness.clearNotes.mockImplementationOnce(async () => {
    harness.bots = [bot()];
    await draw();
    return null;
  });
  await press("Clear notes");
  expect(harness.clearNotes).toHaveBeenCalledWith({ botId: "b1" });
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  expect(document.activeElement?.id).toBe("bots-heading");

  harness.bots = [bot({ toolNames: ["saveNotes"] })];
  await draw();
  await press("Notes of Tidy");
  expect(text()).toContain("No notes yet.");
});

test("a suggestion goes to a new chat as a draft, or away; nothing starts", async () => {
  const { readChatDraft, chatDraftKey } = await import("@/features/conversations/store/chat-drafts");
  harness.bots = [bot({ suggestions: [{ text: "Add <b>tests</b>" }, { text: "Fix a.ts" }, { text: "Old one", closed: true }] })];
  await draw();
  expect(text()).toContain("Add <b>tests</b>");
  expect(text()).not.toContain("Old one");

  await press("Use in a chat: Add <b>tests</b>");
  expect(harness.createConversation).toHaveBeenCalledWith(expect.objectContaining({ projectId: "p1" }));
  expect(readChatDraft(chatDraftKey("p1", "c-new")).text).toBe("Add <b>tests</b>");
  expect(harness.closeSuggestion).toHaveBeenCalledWith({ botId: "b1", text: "Add <b>tests</b>" });
  expect(router.push).toHaveBeenCalledWith("/projects/p1");

  await press("Dismiss: Fix a.ts");
  expect(harness.closeSuggestion).toHaveBeenLastCalledWith({ botId: "b1", text: "Fix a.ts" });
  expect(harness.createConversation).toHaveBeenCalledTimes(1);
  expect(harness.press).not.toHaveBeenCalled();

  harness.bots = [bot({ suggestions: [{ text: "Old one", closed: true }] })];
  await draw();
  expect(text()).not.toContain("Suggestions");
});

test("a suggestion stays when no chat could be made", async () => {
  harness.bots = [bot({ suggestions: [{ text: "Fix a.ts" }] })];
  harness.createConversation.mockRejectedValueOnce(new Error("offline"));
  await draw();
  await press("Use in a chat: Fix a.ts");
  expect(harness.closeSuggestion).not.toHaveBeenCalled();
  expect(router.push).not.toHaveBeenCalled();
});

test("a bot gets a web address, whose secret is shown until the dialog closes", async () => {
  harness.hook = { hook: null, events: [] };
  await draw();
  await press("Web address of Tidy");
  expect(text()).toContain("Each event starts a run and spends your credits, at most about 5 a run and 40 a day, with nobody watching.");
  expect(() => button("Replace secret")).toThrow();

  const hook = { hookId: "h1", kind: "signature", secretAt: 1 };
  harness.makeSecret.mockImplementationOnce(async () => {
    harness.hook = { hook, events: [] };
    return "cnb_first";
  });
  await press("Signed body");
  await press("Create web address");
  expect(harness.makeSecret).toHaveBeenCalledWith("b1", "signature");
  const value = (id: string) => document.querySelector<HTMLInputElement>(`#${id}`)?.value;
  expect(value("bot-hook-address")).toMatch(/\/api\/bot-events\/h1$/);
  expect(value("bot-hook-secret")).toBe("cnb_first");

  await press("Close");
  await press("Web address of Tidy");
  expect(value("bot-hook-secret")).toBeUndefined();
  expect(text()).toContain("can't be shown again");

  await press("Replace secret");
  await press("Replace it");
  expect(harness.makeSecret).toHaveBeenLastCalledWith("b1", "signature");
  expect(value("bot-hook-secret")).toBe("cnb_new");

  await press("Remove address");
  await press("Cancel");
  expect(harness.removeHook).not.toHaveBeenCalled();
  await press("Remove address");
  await press("Remove it");
  expect(harness.removeHook).toHaveBeenCalledWith({ botId: "b1" });
});

test("the owner sees what came in, as plain text, and why it started nothing", async () => {
  harness.hook = {
    hook: { hookId: "h1", kind: "bearer", secretAt: 1 },
    events: [
      { _id: "e2", _creationTime: 2, status: "refused", reason: "Not enough credits.", body: "<b>Build</b> failed", cut: true },
      { _id: "e1", _creationTime: 1, status: "started", body: "" },
    ],
  };
  await draw();
  await press("Web address of Tidy");
  for (const shown of ["Did not start", "Not enough credits.", "<b>Build</b> failed", "Only the beginning was kept.", "Started the bot", "It had no text."]) {
    expect(text()).toContain(shown);
  }
});

test("while bots are switched off no address is made", async () => {
  Object.assign(harness, { page: "off", hook: { hook: null, events: [] } });
  await draw();
  await press("Web address of Tidy");
  await press("Create web address");
  expect(harness.makeSecret).not.toHaveBeenCalled();
});

test("keeping notes is a tick in the editor", async () => {
  await draw();
  await press("Edit Tidy");
  const label = [...document.querySelectorAll("label")].find((element) => element.textContent?.startsWith("Keep notes between runs"))!;
  await act(async () => label.querySelector("button")!.click());
  await press("Save changes");
  expect(harness.update).toHaveBeenCalledWith({ botId: "b1", toolNames: ["saveNotes"] });
});
