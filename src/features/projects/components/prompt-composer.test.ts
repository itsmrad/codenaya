import { Children, isValidElement, type ReactElement, type ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { PromptComposer, type PromptPictures } from "./prompt-composer";
import { PromptInput, PromptInputBody, PromptInputFooter, PromptInputTools } from "@/components/ai-elements/prompt-input";
import { StyleButton } from "@/features/conversations/components/style-button";
import { Select, SelectTrigger } from "@/components/ui/select";

const harness = vi.hoisted(() => {
  const states: unknown[] = [];
  let cursor = 0;
  return {
    states, effects: [] as (() => void)[],
    resetCursor: () => { cursor = 0; },
    useState: (initial: unknown) => {
      const index = cursor++;
      if (!(index in states)) states[index] = initial;
      return [states[index], (value: unknown) => { states[index] = value; }];
    },
  };
});
vi.mock("react", async (original) => ({
  ...await original<typeof import("react")>(),
  useState: harness.useState,
  useEffect: (effect: () => void) => harness.effects.push(effect),
  useRef: () => ({ current: null }),
}));
vi.mock("motion/react", () => ({ useReducedMotion: () => true }));
vi.mock("@/features/conversations/hooks/use-agent-model", () => ({ useAgentModel: () => [{ modelId: "model" }, vi.fn()] }));
vi.mock("@/features/conversations/hooks/use-agent-tasks", () => ({ useSwarmEnabled: () => false }));
vi.mock("@/features/conversations/hooks/use-enhance-prompt", () => ({ useEnhancePrompt: () => ({ isEnhancing: false }) }));
vi.mock("@/features/conversations/components/agent-model-select", () => ({ AgentModelSelect: "div" }));
vi.mock("@/features/conversations/components/composer-attach-button", () => ({ ComposerAttachButton: "button" }));
vi.mock("@/features/conversations/components/enhance-prompt-button", () => ({ EnhancePromptButton: "button" }));
vi.mock("@/features/conversations/components/plan-mode-toggle", () => ({ PlanModeToggle: "mode-toggle" }));
vi.mock("@/components/ai-elements/prompt-input", () => ({
  PromptInput: "form", PromptInputBody: "div", PromptInputFooter: "footer",
  PromptInputSubmit: "button", PromptInputSpeechButton: "button", PromptInputTextarea: "textarea", PromptInputTools: "prompt-tools",
}));

function find(node: ReactNode, type: unknown): ReactElement<Record<string, unknown>> {
  if (isValidElement(node)) {
    if (node.type === type) return node as ReactElement<Record<string, unknown>>;
    for (const child of Children.toArray((node.props as { children?: ReactNode }).children)) {
      const found = find(child, type);
      if (found) return found;
    }
  }
  return undefined!;
}

beforeEach(() => {
  harness.states.length = 0;
  harness.effects.length = 0;
  vi.clearAllMocks();
});

afterEach(() => vi.unstubAllGlobals());

it.each(["A Next.js blog", "Use TanStack Start for a blog"])("lets the prompt decide: %s", async (prompt) => {
  const onSubmit = vi.fn().mockResolvedValue(true);
  const getItem = vi.fn().mockReturnValue("next");
  vi.stubGlobal("localStorage", { getItem });
  harness.resetCursor();
  const tree = PromptComposer({ onSubmit });
  for (const effect of harness.effects) effect();
  expect(find(tree, Select)).toBeUndefined();
  expect(find(tree, SelectTrigger)).toBeUndefined();
  await (find(tree, PromptInput).props.onSubmit as (message: { text: string }) => Promise<void>)({ text: prompt });
  expect(onSubmit).toHaveBeenCalledWith(prompt, "build", undefined, undefined, undefined);
  expect(getItem).not.toHaveBeenCalled();
});

it.each(["next", "vite", "tanstack-start"] as const)("passes through a landing/template framework: %s", async (initialFramework) => {
  const onSubmit = vi.fn().mockResolvedValue(true);
  harness.resetCursor();
  const tree = PromptComposer({ onSubmit, initialFramework });
  expect(find(tree, Select)).toBeUndefined();
  await (find(tree, PromptInput).props.onSubmit as (message: { text: string }) => Promise<void>)({ text: "A blog" });
  expect(onSubmit).toHaveBeenCalledWith("A blog", "build", initialFramework, undefined, undefined);
});

it("sends the picked style, and neither shows nor sends one for a plan", async () => {
  const onSubmit = vi.fn().mockResolvedValue(true);
  const render = () => {
    harness.resetCursor();
    return PromptComposer({ onSubmit, initialPrompt: "A shop", initialDesignKit: "arcade" });
  };
  const submit = () => (find(render(), PromptInput).props.onSubmit as (message: { text: string }) => Promise<void>)({ text: "A shop" });

  expect(find(render(), StyleButton).props).toMatchObject({ value: "arcade", words: "A shop" });
  (find(render(), StyleButton).props.onValueChange as (kit: string) => void)("bright-shop");
  (find(render(), "mode-toggle").props.onModeChange as (mode: string) => void)("plan");
  expect(find(render(), StyleButton)).toBeUndefined();
  onSubmit.mockResolvedValueOnce(false);
  await submit();
  expect(onSubmit).toHaveBeenLastCalledWith("A shop", "plan", undefined, undefined, undefined);

  (find(render(), "mode-toggle").props.onModeChange as (mode: string) => void)("build");
  await submit();
  expect(onSubmit).toHaveBeenLastCalledWith("A shop", "build", undefined, "bright-shop", undefined);
  // The next app starts without it.
  expect(find(render(), StyleButton).props.value).toBeUndefined();
});

it("puts the modes and the model under the textarea, without a framework row or a counter", () => {
  harness.resetCursor();
  const tree = PromptComposer({ onSubmit: vi.fn(), initialPrompt: "A kanban board" });
  const rows = Children.toArray(find(tree, PromptInput).props.children as ReactNode);
  expect(rows.map((row) => (row as ReactElement).type)).toEqual([PromptInputBody, PromptInputFooter]);
  const tools = Children.toArray(find(tree, PromptInputTools).props.children as ReactNode);
  expect(tools).toHaveLength(2);
  expect(find(tools[0], "mode-toggle")).toBeDefined();
  expect(find(tree, Select)).toBeUndefined();
});

it("keeps the pictures when nothing was started, and waits for ones that can't be sent yet", async () => {
  const onSubmit = vi.fn().mockResolvedValue(false);
  const file = { id: "a", type: "file" as const, url: "blob:a", mediaType: "image/png" };
  const submit = (pictures: Partial<PromptPictures>) => {
    harness.resetCursor();
    const tree = PromptComposer({ onSubmit, pictures: { fileState: [[file], vi.fn()], render: () => null, ...pictures } });
    return (find(tree, PromptInput).props.onSubmit as (message: object) => Promise<void>)({ text: "Like this", files: [file] });
  };
  // PromptInput drops the files of a submit that ends without an error.
  await expect(submit({})).rejects.toThrow();
  expect(onSubmit).toHaveBeenCalledTimes(1);
  await submit({ blocked: true });
  await submit({ fileState: [[{ ...file, prepare: async () => new File([], "a") }], vi.fn()] });
  expect(onSubmit).toHaveBeenCalledTimes(1);
});

it("holds \"Plan pages first\" as Start for pictures, and keeps the box when the plan is closed", async () => {
  const onSubmit = vi.fn().mockResolvedValue(false);
  const file = { id: "a", type: "file" as const, url: "blob:a", mediaType: "image/png" };
  const render = (pictures: Partial<PromptPictures> = {}) => {
    harness.resetCursor();
    return PromptComposer({
      onSubmit, initialPrompt: "Like this", initialMode: "plan",
      pictures: { fileState: [[file], vi.fn()], render: () => null, ...pictures },
    });
  };
  // The first button in the box: the style button is not there for a plan.
  const press = async (tree: ReactNode) => {
    const button = find(tree, "button");
    expect(find(button, "span").props.children).toBe("Plan pages first");
    (button.props.onClick as () => void)();
    await new Promise((resolve) => setTimeout(resolve));
    return button.props.disabled;
  };
  const holds: Partial<PromptPictures>[] = [
    { blocked: true },
    { fileState: [[{ ...file, prepare: async () => new File([], "a") }], vi.fn()] },
  ];
  for (const hold of holds) expect(await press(render(hold))).toBe(true);
  expect(onSubmit).not.toHaveBeenCalled();

  // It sends no files along, so a start that didn't happen must not look for them.
  expect(await press(render())).toBe(false);
  expect(onSubmit).toHaveBeenCalledExactlyOnceWith("Like this", "plan", undefined, undefined, true);
  expect(find(render(), "textarea").props.value).toBe("Like this");
});
