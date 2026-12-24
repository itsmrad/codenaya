// @vitest-environment happy-dom
import { type ComponentProps, act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { toast } from "sonner";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import type { PromptInputMessage } from "@/components/ai-elements/prompt-input";
import { TooltipProvider } from "@/components/ui/tooltip";
import type { Id } from "../../../../convex/_generated/dataModel";
import { EMPTY_DRAFT, chatDraftKey, readChatDraft, updateChatDraft } from "../store/chat-drafts";
import { ChatComposer } from "./chat-composer";

vi.mock("@/features/projects/hooks/use-files", () => ({ useFiles: () => [] }));
vi.mock("@/features/skills/hooks/use-skills", () => ({ useProjectSkills: () => [] }));
vi.mock("./agent-model-select", () => ({ AgentModelSelect: () => null }));
vi.mock("./supervision-picker", () => ({ SupervisionPicker: () => null }));
vi.mock("./effort-picker", () => ({ EffortPicker: () => null }));
vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { error: vi.fn(), info: vi.fn() }) }));

/** Each photo's pending conversion, by file name, in the order they started. */
const work = vi.hoisted(() => new Map<string, { done: (file: File) => void; fail: () => void }>());
vi.mock("../prepare-chat-image", async (original) => ({
  ...(await original<typeof import("../prepare-chat-image")>()),
  prepareChatImage: (file: File) =>
    file.type === "image/png"
      ? null
      : () => new Promise<File>((done, reject) => work.set(file.name, { done, fail: () => reject(new Error("unreadable")) })),
}));

const onSubmit = vi.fn<(message: PromptInputMessage) => Promise<void>>(async () => {});
const props = (conversationId: string | null): ComponentProps<typeof ChatComposer> => ({
  projectId: "p1" as Id<"projects">,
  conversationId: conversationId as Id<"conversations"> | null,
  onSubmit,
  sending: false,
  running: false,
  importing: false,
  delivery: "after",
  onDeliveryChange: () => {},
  mode: "build",
  onModeChange: () => {},
  swarmEnabled: false,
  model: { modelId: "m" },
  onModelChange: () => {},
  acceptsImages: true,
  notices: null,
  children: null,
});
let root: Root;
let host: HTMLElement;
let mounted: boolean;

const show = (conversationId: string | null) =>
  act(async () => root.render(createElement(TooltipProvider, null, createElement(ChatComposer, props(conversationId)))));
const leave = async () => {
  if (mounted) await act(async () => root.unmount());
  mounted = false;
};
const attach = (...files: File[]) =>
  act(async () => {
    const input = host.querySelector<HTMLInputElement>('input[type="file"]')!;
    Object.defineProperty(input, "files", { value: files, configurable: true });
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
const heic = (name: string) => new File(["heic"], name, { type: "" });
const png = new File(["png"], "logo.png", { type: "image/png" });
const finish = (name: string) =>
  act(async () => work.get(name)!.done(new File(["jpeg"], name, { type: "image/jpeg" })));
const chips = () => [...host.querySelectorAll('[data-testid="composer-attachments"] li')];
const send = () => host.querySelector<HTMLButtonElement>('button[type="submit"]')!;
const status = () => host.querySelector('form [role="status"].sr-only')!.textContent;
const createUrl = vi.spyOn(URL, "createObjectURL");

beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.clearAllMocks();
  work.clear();
  for (const id of ["c1", "c2"]) updateChatDraft(chatDraftKey("p1", id), { ...EMPTY_DRAFT, text: "Like this" });
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  mounted = true;
  await show("c1");
});
afterEach(async () => {
  await leave();
  host.remove();
  vi.unstubAllGlobals();
});

it("says it is preparing, keeps Send off, then sends the JPEG", async () => {
  await attach(heic("IMG_1.heic"));
  expect(chips()[0].textContent).toContain("Preparing…");
  expect(chips()[0].querySelector("img")).toBeNull();
  expect(status()).toBe("Preparing pictures");
  expect(send().disabled).toBe(true);
  // Not only the button: nothing else may submit the form either.
  await act(async () => void host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
  expect(onSubmit).not.toHaveBeenCalled();

  await finish("IMG_1.heic");
  expect(chips()[0].querySelector("img")!.src).toMatch(/^blob:/);
  expect(status()).toBe("1 picture attached");
  expect(send().disabled).toBe(false);
  await act(async () => {
    send().click();
    await vi.waitFor(() => expect(onSubmit).toHaveBeenCalled());
  });
  // happy-dom can't read a blob: URL back, so only the type shows it is the JPEG.
  expect(onSubmit.mock.calls[0][0].files.map(({ mediaType }) => mediaType)).toEqual(["image/jpeg"]);
});

it("attaches a picture that needs nothing at once", async () => {
  await attach(png);
  expect(chips()[0].querySelector("img")).not.toBeNull();
  expect(status()).toBe("1 picture attached");
  expect(send().disabled).toBe(false);
});

it("prepares one photo at a time and keeps their order", async () => {
  await attach(heic("a.heic"), png, heic("b.heic"));
  expect([...work.keys()]).toEqual(["a.heic"]);
  await finish("a.heic");
  expect([...work.keys()]).toEqual(["a.heic", "b.heic"]);
  expect(send().disabled).toBe(true);
  await finish("b.heic");
  expect(chips().map((chip) => chip.querySelector("img")!.alt)).toEqual(["a.heic", "logo.png", "b.heic"]);
  expect(send().disabled).toBe(false);
});

it("names a photo the browser can't read and keeps the others", async () => {
  await attach(png, heic("IMG_1.heic"));
  await act(async () => work.get("IMG_1.heic")!.fail());
  expect(toast.error).toHaveBeenCalledExactlyOnceWith(expect.stringContaining("This browser can't read “IMG_1.heic”"));
  expect(chips()).toHaveLength(1);
  expect(send().disabled).toBe(false);
});

it("names a file that is no picture, also next to one that is", async () => {
  await attach(png, new File(["pdf"], "brief.pdf", { type: "application/pdf" }));
  expect(toast.error).toHaveBeenCalledExactlyOnceWith(expect.stringContaining("“brief.pdf”"));
  expect(chips()).toHaveLength(1);
});

it.each([
  ["it was removed", () => act(async () => host.querySelector<HTMLButtonElement>('[aria-label^="Remove IMG_1"]')!.click())],
  ["another chat was opened", () => show("c2")],
  ["the chat was closed", leave],
])("drops a photo that is ready after %s", async (_when, stop) => {
  await attach(heic("IMG_1.heic"));
  await stop();
  await finish("IMG_1.heic");
  expect(chips()).toEqual([]);
  expect(createUrl).not.toHaveBeenCalled();
  expect(toast.error).not.toHaveBeenCalled();
});

it("says nothing about a photo that fails after another chat was opened", async () => {
  await attach(heic("IMG_1.heic"));
  await show("c2");
  await act(async () => work.get("IMG_1.heic")!.fail());
  expect(toast.error).not.toHaveBeenCalled();
});

it("puts a text file in the draft it was attached to, next to a picture", async () => {
  await attach(png, new File(["a,b\n1,2\n"], "prices.csv", { type: "text/csv" }));
  await show("c2");
  await act(() => vi.waitFor(() => expect(readChatDraft(chatDraftKey("p1", "c1")).contexts).toHaveLength(1)));
  expect(readChatDraft(chatDraftKey("p1", "c1")).contexts[0]).toMatchObject({ fileName: "prices.csv", document: true, endLine: 2 });
  expect(chips()).toEqual([]);
  await show("c1");
  expect(host.querySelector('[aria-label="Remove prices.csv, 2 lines"]')).not.toBeNull();
  expect(toast.error).not.toHaveBeenCalled();
});

it("goes on preparing a photo in its own chat, also when that chat was only just created", async () => {
  await attach(heic("IMG_1.heic"));
  await show("c2");
  expect(chips()).toEqual([]);
  await show("c1");
  expect(chips()[0].textContent).toContain("Preparing…");
  await finish("IMG_1.heic");
  expect(chips()[0].querySelector("img")).not.toBeNull();

  await show(null);
  await attach(heic("IMG_2.heic"));
  await show("c2");
  expect(chips()[0].textContent).toContain("Preparing…");
  await finish("IMG_2.heic");
  expect(chips()[0].querySelector("img")!.alt).toBe("IMG_2.heic");
});
