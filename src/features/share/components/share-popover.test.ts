import { beforeEach, expect, test, vi } from "vitest";
import type { ReactElement } from "react";
import type { Id } from "../../../../convex/_generated/dataModel";
import { SecurityScanDialog } from "@/features/security/components/security-scan-dialog";
import { SharePopover } from "./share-popover";

const mocks = vi.hoisted(() => ({ mutation: vi.fn(), query: vi.fn(), fetch: vi.fn(), states: [] as unknown[], cursor: 0,
  project: { shareToken: undefined as string | undefined, shareEnabled: true, shareMode: "snapshot", shareKeepLiveMinutes: 0 } }));
vi.mock("react", async original => ({ ...await original<typeof import("react")>(),
  useMemo: (create: () => unknown) => create(),
  useState: (initial: unknown) => {
    const index = mocks.cursor++;
    if (!(index in mocks.states)) mocks.states[index] = initial;
    return [mocks.states[index], (value: unknown) => { mocks.states[index] = value; }];
  },
}));
// Like Convex: `useQuery` throws a failed query, `useQueries` returns it.
vi.mock("convex/react", () => ({
  useMutation: () => mocks.mutation,
  useQuery: (query: unknown, args: unknown) => {
    const result = args === "skip" ? undefined : mocks.query(query, args);
    if (result instanceof Error) throw result;
    return result;
  },
  useQueries: (requests: Record<string, { query: unknown; args: unknown }>) =>
    Object.fromEntries(Object.entries(requests).map(([name, { query, args }]) => [name, mocks.query(query, args)])),
}));
vi.mock("@/features/projects/hooks/use-projects", () => ({ useProject: () => mocks.project }));
vi.mock("@/features/security/components/security-scan-dialog", () => ({ SecurityScanDialog: () => null }));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

type Element = ReactElement<Record<string, unknown>>;
function elements(node: unknown): Element[] {
  if (!node || typeof node !== "object" || !("props" in node)) return [];
  const element = node as Element;
  return [element, ...[element.props.children].flat().flatMap(elements)];
}
function render() {
  mocks.cursor = 0;
  return elements(SharePopover({ projectId: "project" as Id<"projects"> }));
}

beforeEach(() => {
  mocks.project.shareToken = undefined; mocks.project.shareEnabled = true;
  mocks.states = []; mocks.mutation.mockReset(); mocks.query.mockReset(); mocks.fetch.mockReset();
  mocks.fetch.mockResolvedValue({ ok: true, json: async () => ({ status: "saved" }) });
  vi.stubGlobal("fetch", mocks.fetch);
  vi.stubGlobal("window", { location: { origin: "https://codenaya.tech" } });
});

test.each([undefined, "a".repeat(32)])("options stay local until Generate/Update (existing token: %s)", async token => {
  mocks.project.shareToken = token;
  const selects = render().filter(element => typeof element.props.onValueChange === "function");
  (selects[0].props.onValueChange as (value: string) => void)("latest");
  (selects[1].props.onValueChange as (value: string) => void)("30");
  expect(mocks.mutation).not.toHaveBeenCalled();
  expect(mocks.fetch).not.toHaveBeenCalled();
  const button = render().find(element => element.props.children === (token ? "Update link" : "Generate link"))!;
  await (button.props.onClick as () => Promise<void>)();
  expect(mocks.fetch).toHaveBeenCalledTimes(1);
  expect(JSON.parse(mocks.fetch.mock.calls[0][1].body)).toMatchObject({ mode: "latest", minutes: 30 });
  expect(mocks.mutation).not.toHaveBeenCalled();
});


test("first Generate is enabled without a toggle; disabled existing links can reuse their slug", async () => {
  let tree = render();
  expect(tree.filter(element => typeof element.props.onCheckedChange === "function")).toHaveLength(0);
  const generate = tree.find(element => element.props.children === "Generate link")!;
  expect(generate.props.disabled).toBe(false);
  await (generate.props.onClick as () => Promise<void>)();
  await vi.waitFor(() => expect(render().find(element => element.props.children === "Generate link")?.props.disabled).toBe(false));
  expect(mocks.fetch).toHaveBeenCalledTimes(1);

  mocks.project.shareToken = "a".repeat(32);
  mocks.project.shareEnabled = false;
  tree = render();
  const toggle = tree.find(element => typeof element.props.onCheckedChange === "function")!;
  expect(toggle.props.checked).toBe(false);
  await (toggle.props.onCheckedChange as (on: boolean) => Promise<void>)(true);
  expect(mocks.fetch).toHaveBeenCalledTimes(2);
  expect(mocks.mutation).not.toHaveBeenCalled();
});

test("turning off an existing link is one explicit mutation", async () => {
  mocks.project.shareToken = "a".repeat(32);
  const toggle = render().find(element => typeof element.props.onCheckedChange === "function")!;
  expect(toggle.props.checked).toBe(true);
  await (toggle.props.onCheckedChange as (on: boolean) => Promise<void>)(false);
  expect(mocks.mutation).toHaveBeenCalledTimes(1);
  expect(mocks.fetch).not.toHaveBeenCalled();
});

test.each(["mode", "snapshot refresh"])("off/on does not publish a staged %s draft", async draft => {
  mocks.project.shareToken = "a".repeat(32);
  if (draft === "mode") {
    const selects = render().filter(element => typeof element.props.onValueChange === "function");
    (selects[0].props.onValueChange as (value: string) => void)("latest");
    (selects[1].props.onValueChange as (value: string) => void)("30");
  } else {
    const refresh = render().find(element => element.props.children === "Update shared version")!;
    (refresh.props.onClick as () => void)();
  }
  const switchIn = () => render().find(element => typeof element.props.onCheckedChange === "function")!;
  await (switchIn().props.onCheckedChange as (on: boolean) => Promise<void>)(false);
  await (switchIn().props.onCheckedChange as (on: boolean) => Promise<void>)(true);
  expect(JSON.parse(mocks.fetch.mock.calls[0][1].body)).toEqual({ projectId: "project", enableOnly: true });
  // The draft is still local and requires its own explicit Update.
  const update = render().find(element => element.props.children === "Update link")!;
  await (update.props.onClick as () => Promise<void>)();
  expect(JSON.parse(mocks.fetch.mock.calls[1][1].body)).toMatchObject(draft === "mode"
    ? { mode: "latest", minutes: 30, updateSnapshot: false }
    : { mode: "snapshot", minutes: 0, updateSnapshot: true });
});

test("the switch stays off while enabling is in flight and after a failed save", async () => {
  mocks.project.shareToken = "a".repeat(32);
  mocks.project.shareEnabled = false;
  let finish!: (value: unknown) => void;
  mocks.fetch.mockReturnValue(new Promise(resolve => { finish = resolve; }));
  const switchIn = () => render().find(element => typeof element.props.onCheckedChange === "function")!;
  const pending = (switchIn().props.onCheckedChange as (on: boolean) => Promise<void>)(true);
  expect(switchIn().props).toMatchObject({ checked: false, disabled: true, "aria-busy": true });
  finish({ ok: false, json: async () => ({ error: "nope" }) });
  await pending;
  expect(switchIn().props).toMatchObject({ checked: false, disabled: false, "aria-busy": false });
  // A save that throws also leaves the saved (off) state.
  mocks.fetch.mockRejectedValueOnce(new Error("offline"));
  await (switchIn().props.onCheckedChange as (on: boolean) => Promise<void>)(true);
  expect(switchIn().props).toMatchObject({ checked: false, disabled: false });
});

const finding = { file: "src/pay.ts", line: 2, rule: "stripe", severity: "high", id: "a".repeat(32) };
const newer = { ...finding, line: 9, id: "b".repeat(32) };
type Pending = { findings: unknown[]; failed: boolean; title?: string; description?: string; proceed: (acknowledged: boolean) => Promise<void> };
const dialog = () => render().find(element => element.type === SecurityScanDialog)!.props as { pending: Pending | null; onDismiss: () => void };
const refuse = (code: string, findings: unknown[]) =>
  mocks.fetch.mockResolvedValueOnce({ ok: false, json: async () => ({ error: "Review", code, findings }) });
const sent = () => mocks.fetch.mock.calls.map(([, init]) => JSON.parse(init.body));
const click = async (label: string) => {
  (render().find(element => element.props.children === label)!.props.onClick as () => void)();
  await vi.waitFor(() => expect(mocks.states).not.toContain(true));
};
/** The popover of a link that is on. */
const openPopover = () => {
  mocks.project.shareToken = "a".repeat(32);
  const popover = render().find(element => typeof element.props.onOpenChange === "function")!;
  (popover.props.onOpenChange as (open: boolean) => void)(true);
};
const text = () => render().map(element => element.props.children).flat().filter(child => typeof child === "string").join(" ");

test.each([
  ["secrets_found", [finding], false, undefined],
  ["scan_too_large", [], true, "Project too large to check"],
])("a %s refusal opens the review; continuing accepts exactly what was shown", async (code, findings, failed, title) => {
  refuse(code, findings);
  await click("Generate link");
  expect(dialog().pending).toMatchObject({ findings, failed });
  expect(dialog().pending!.title).toBe(title);
  await dialog().pending!.proceed(true);
  const [first, second] = sent();
  expect(first).not.toHaveProperty("acceptedFindings");
  expect(second).toEqual({ ...first, acceptedFindings: { ids: findings.map(({ id }) => id), tooLarge: failed } });
});

// A saved version over 4 MiB can't be copied (`copyCheckpointFiles`), so the dialog must not promise Remix.
test.each(["snapshot", "latest"])("the too large dialog says what visitors can Remix: %s", async mode => {
  const select = render().find(element => typeof element.props.onValueChange === "function")!;
  (select.props.onValueChange as (value: string) => void)(mode);
  refuse("scan_too_large", []);
  await click("Generate link");
  const { description } = dialog().pending!;
  if (mode === "latest") expect(description).toContain("visitors can Remix it without a check for as long as it stays this large");
  else {
    expect(description).toContain("Visitors can’t Remix a saved version over 4 MB");
    expect(description).not.toContain("visitors can Remix it without a check");
  }
});

test("a finding that appears during the review opens it again", async () => {
  refuse("secrets_found", [finding]);
  await click("Generate link");
  refuse("secrets_found", [finding, newer]);
  await dialog().pending!.proceed(true);
  expect(dialog().pending).toMatchObject({ findings: [finding, newer] });
  await dialog().pending!.proceed(true);
  expect(sent()[2].acceptedFindings).toEqual({ ids: [finding.id, newer.id], tooLarge: false });
});

test("turning a link on can be refused and reviewed too; dismissing shares nothing", async () => {
  mocks.project.shareToken = "a".repeat(32);
  mocks.project.shareEnabled = false;
  refuse("secrets_found", [finding]);
  const toggle = render().find(element => typeof element.props.onCheckedChange === "function")!;
  await (toggle.props.onCheckedChange as (on: boolean) => Promise<void>)(true);
  expect(dialog().pending).toMatchObject({ findings: [finding] });
  dialog().onDismiss();
  expect(dialog().pending).toBeNull();
  expect(mocks.fetch).toHaveBeenCalledTimes(1);
});

test("Review on a paused link runs the check again without applying drafts", async () => {
  mocks.query.mockReturnValue(true);
  openPopover();
  refuse("secrets_found", [finding]);
  (render().find(element => element.props.children === "Review")!.props.onClick as () => void)();
  await vi.waitFor(() => expect(dialog().pending).toMatchObject({ findings: [finding], failed: false }));
  // The project shares a snapshot, so fixing the files alone changes nothing.
  expect(dialog().pending!.description).toContain("update the shared version too");
  await dialog().pending!.proceed(true);
  expect(sent()).toEqual([
    { projectId: "project", enableOnly: true },
    { projectId: "project", enableOnly: true, acceptedFindings: { ids: [finding.id], tooLarge: false } },
  ]);
});

test("a check that fails is reported, and the link can still be turned off", async () => {
  mocks.query.mockReturnValue(new Error("Server Error"));
  openPopover();
  expect(text()).toContain("Security check unavailable");
  expect(render().find(element => element.props.children === "Review")).toBeUndefined();
  const toggle = render().find(element => typeof element.props.onCheckedChange === "function")!;
  await (toggle.props.onCheckedChange as (on: boolean) => Promise<void>)(false);
  expect(mocks.mutation).toHaveBeenCalledTimes(1);
});

test("the shared files are only checked while the popover is open", () => {
  mocks.project.shareToken = "a".repeat(32);
  render();
  expect(mocks.query).not.toHaveBeenCalled();
  openPopover();
  render();
  expect(mocks.query.mock.lastCall![1]).toEqual({ projectId: "project" });
});

test("saving options on a link that is off says it turns the link on", () => {
  mocks.project.shareToken = "a".repeat(32);
  mocks.project.shareEnabled = false;
  const selects = render().filter(element => typeof element.props.onValueChange === "function");
  (selects[0].props.onValueChange as (value: string) => void)("latest");
  const labels = render().map(element => element.props.children);
  expect(labels).toContain("Update and turn on link");
  expect(labels).not.toContain("Update link");
});
