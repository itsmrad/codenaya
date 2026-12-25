// @vitest-environment happy-dom
import { type ComponentProps, act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Id } from "../../../../convex/_generated/dataModel";
import { TooltipProvider } from "@/components/ui/tooltip";
import { EMPTY_DRAFT, chatDraftKey, updateChatDraft } from "../store/chat-drafts";
import { ChatComposer } from "./chat-composer";

const FILES = ["Header.tsx", "Hero.tsx", "Dockerfile", ".env"].map((name, index) => ({
  _id: name, name, type: "file", updatedAt: 10 - index,
}));
vi.mock("@/features/projects/hooks/use-files", () => ({ useFiles: () => FILES }));
vi.mock("@/features/skills/hooks/use-skills", () => ({
  useProjectSkills: () => [{ key: "k1", name: "review", description: "Reviews", enabled: true }],
}));
vi.mock("@/components/file-type-icon", () => ({ FileTypeIcon: () => null }));
vi.mock("./agent-model-select", () => ({ AgentModelSelect: () => null }));
vi.mock("./supervision-picker", () => ({ SupervisionPicker: () => null }));
vi.mock("./effort-picker", () => ({ EffortPicker: () => null }));
vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { error: vi.fn(), info: vi.fn() }) }));

const DRAFT = chatDraftKey("p1", "c1");
const onSubmit = vi.fn(async () => {});
const props: ComponentProps<typeof ChatComposer> = {
  projectId: "p1" as Id<"projects">,
  conversationId: "c1" as Id<"conversations">,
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
};
/** Where the chat panel listens for the Esc that stops a run. */
const onDocumentKey = vi.fn();
let root: Root;
let host: HTMLElement;

const textarea = () => host.querySelector("textarea")!;
const options = () => [...host.querySelectorAll<HTMLElement>("[role=option]")];
const names = () => options().map((option) => option.textContent);
const announced = () => host.querySelector(".chat-composer .sr-only[aria-live]")!.textContent;
const type = (text: string, cursor = text.length) =>
  act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(textarea(), text);
    textarea().setSelectionRange(cursor, cursor);
    textarea().dispatchEvent(new Event("input", { bubbles: true }));
  });
const press = (key: string) =>
  act(async () => void textarea().dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })));

beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  onSubmit.mockClear();
  onDocumentKey.mockClear();
  updateChatDraft(DRAFT, EMPTY_DRAFT);
  document.addEventListener("keydown", onDocumentKey);
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  await act(async () =>
    root.render(
      createElement(
        TooltipProvider,
        null,
        createElement(ChatComposer, props),
      ),
    ),
  );
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  document.removeEventListener("keydown", onDocumentKey);
  vi.unstubAllGlobals();
});

describe("the @ files menu", () => {
  it("lists the project's files, without secret ones, and says which one is picked", async () => {
    await type("Fix @");
    expect(names()).toEqual(["Header.tsx", "Hero.tsx", "Dockerfile"]);
    expect(host.querySelector("[role=listbox]")!.getAttribute("aria-label")).toBe("Files");
    expect(announced()).toBe("Header.tsx, 1 of 3");
    await press("ArrowDown");
    expect(announced()).toBe("Hero.tsx, 2 of 3");
  });

  it("picks with Enter instead of sending; the next Enter sends", async () => {
    await type("Fix @he");
    await press("ArrowDown");
    await press("Enter");
    expect(textarea().value).toBe("Fix @Hero.tsx ");
    expect(options()).toEqual([]);
    expect(announced()).toBe("");
    expect(onSubmit).not.toHaveBeenCalled();
    await press("Enter");
    expect(onSubmit).toHaveBeenCalledOnce();
  });

  it("picks with a tap, in the middle of the text, and leaves the cursor after it", async () => {
    await type("Make @dock smaller", 10);
    await act(async () => options()[0].click());
    expect(textarea().value).toBe('Make @"Dockerfile" smaller');
    expect(textarea().selectionStart).toBe('Make @"Dockerfile" '.length);
    expect(options()).toEqual([]);
  });

  it("closes with Esc, which never reaches the panel that stops a run", async () => {
    await type("Fix @he");
    await press("Escape");
    expect(options()).toEqual([]);
    expect(textarea().value).toBe("Fix @he");
    expect(onDocumentKey).not.toHaveBeenCalled();
    await press("Escape");
    expect(onDocumentKey).toHaveBeenCalledOnce();
  });

  it("closes when the cursor moves away, so Enter sends", async () => {
    await type("Fix @he");
    await act(async () => {
      textarea().focus();
      textarea().setSelectionRange(1, 1);
      textarea().dispatchEvent(new KeyboardEvent("keyup", { key: "ArrowLeft", bubbles: true }));
    });
    expect(options()).toEqual([]);
  });

  it("stays closed for packages and emails, so Enter sends", async () => {
    for (const text of ["install @types/node", "mail he@hero"]) {
      await type(text);
      expect(options()).toEqual([]);
    }
    await press("Enter");
    expect(onSubmit).toHaveBeenCalledOnce();
  });
});

it("still picks a skill with /", async () => {
  await type("/rev");
  expect(names()).toEqual(["/reviewReviews"]);
  await press("Enter");
  expect(textarea().value).toBe("/review ");
  expect(onSubmit).not.toHaveBeenCalled();
});

it("keeps the files the text points at when Enhance drops one", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ prompt: "Larger buttons in @Header.tsx" }))));
  await type('bigger buttons in @Header.tsx and @"Dockerfile"');
  await act(async () => host.querySelector<HTMLButtonElement>('button[aria-label="Enhance prompt"]')!.click());
  await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 0))));
  expect(textarea().value).toBe('Larger buttons in @Header.tsx\n\nFiles: @"Dockerfile"');
});

describe("the marks behind the text", () => {
  const layer = () => host.querySelector<HTMLElement>('[data-testid="composer-text-marks"]');

  const marks = new Map<string, Set<Range>>();
  const marked = (name: string) => [...(marks.get(name) ?? [])].map(String);
  beforeEach(() => {
    marks.clear();
    vi.stubGlobal("Highlight", class extends Set<Range> {
      constructor(...ranges: Range[]) {
        super(ranges);
      }
    });
    vi.stubGlobal("CSS", { supports: () => true, highlights: marks });
  });

  it("follow the text, which stays the box's own, and are not read out", async () => {
    const box = textarea();
    await type("Make it bigger");
    expect(layer()).toBeNull();
    const text = "- Make `App` **bigger**\n";
    await type(text);
    expect(textarea()).toBe(box);
    expect(box.value).toBe(text);
    // One piece of text: cut in elements, its letters would stand elsewhere than in the box.
    expect(layer()!.firstChild!.childNodes).toHaveLength(1);
    // One more line end, so an empty last line has its height.
    expect(layer()!.textContent).toBe(`${text}\n`);
    expect(marked("composer-code")).toEqual(["`App`"]);
    expect(marked("composer-bold")).toEqual(["-", "**bigger**"]);
    expect(layer()!.getAttribute("aria-hidden")).toBe("true");
    await type("Make it bigger");
    expect(layer()).toBeNull();
    expect(marks.size).toBe(0);
  });

  it("scroll with the text, and are as wide as it without its scrollbar", async () => {
    Object.defineProperty(textarea(), "offsetWidth", { value: 336 });
    Object.defineProperty(textarea(), "clientWidth", { value: 321 });
    await type("- one\n- two");
    expect(layer()!.style.right).toBe("15px");
    textarea().scrollTop = 40;
    textarea().dispatchEvent(new Event("scroll"));
    expect(layer()!.scrollTop).toBe(40);
  });

  it("leave Enter and the @ menu as they are", async () => {
    await type("- **Fix** @he");
    expect(names()).toEqual(["Header.tsx", "Hero.tsx"]);
    await press("Enter");
    expect(textarea().value).toBe("- **Fix** @Header.tsx ");
    await press("Enter");
    expect(onSubmit).toHaveBeenCalledOnce();
  });
});

// Send was cut off at 390 px wherever the browser also shows the microphone.
it("makes room for Send on a phone and in a narrow panel: its word goes, and the other buttons may shrink", () => {
  const send = host.querySelector("button[aria-label=Send]")!;
  expect(send.querySelector("span")!.className).toBe("hidden md:@md:inline");
  expect(send.querySelector("svg")!.getAttribute("class")).not.toContain("hidden");
  const attach = host.querySelector("button[aria-label='Attach files']")!;
  for (const element of [attach, attach.parentElement!]) expect(element.className.split(" ")).not.toContain("shrink-0");
});
