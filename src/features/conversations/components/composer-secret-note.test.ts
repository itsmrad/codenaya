// @vitest-environment happy-dom
import { type ComponentProps, act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { toast } from "sonner";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { TooltipProvider } from "@/components/ui/tooltip";
import type { Id } from "../../../../convex/_generated/dataModel";
import { EMPTY_DRAFT, chatDraftKey, readChatDraft, updateChatDraft } from "../store/chat-drafts";
import { ChatComposer } from "./chat-composer";

const env = vi.hoisted(() => ({ vars: undefined as { key: string }[] | undefined, post: vi.fn() }));
vi.mock("ky", () => ({ default: { post: env.post } }));
vi.mock("@/features/integrations/hooks/use-integrations", () => ({ useEnvVars: () => env.vars }));
vi.mock("@/features/projects/hooks/use-files", () => ({ useFiles: () => [] }));
vi.mock("@/features/skills/hooks/use-skills", () => ({ useProjectSkills: () => [] }));
vi.mock("./supervision-picker", () => ({ SupervisionPicker: () => null }));
vi.mock("./effort-picker", () => ({ EffortPicker: () => null }));
vi.mock("./agent-model-select", () => ({ AgentModelSelect: () => null }));
vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { error: vi.fn(), info: vi.fn(), success: vi.fn() }) }));

// In two parts: whole, it looks like a real key to a secret scanner.
const key = `sk_live_${"a1B2c3D4e5F6g7H8i9J0k1L2"}`;
const draftKey = chatDraftKey("p1", "c1");
const props: ComponentProps<typeof ChatComposer> = {
  projectId: "p1" as Id<"projects">,
  conversationId: "c1" as Id<"conversations">,
  onSubmit: async () => {},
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
let root: Root;
let host: HTMLElement;
const show = () => act(async () => root.render(createElement(TooltipProvider, null, createElement(ChatComposer, props))));
const type = (text: string) => act(async () => updateChatDraft(draftKey, { ...EMPTY_DRAFT, text }));
const button = () => [...host.querySelectorAll("button")].find((element) => /^Stor/.test(element.textContent ?? ""));
const press = () => act(async () => button()!.click());

beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.clearAllMocks();
  env.post.mockResolvedValue({});
  env.vars = [];
  updateChatDraft(draftKey, EMPTY_DRAFT);
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  await show();
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

it("stores the key with one press and leaves only its name", async () => {
  await type("Make the button bigger");
  expect(button()).toBeUndefined();
  await type(`Take payments with ${key}`);
  await press();
  expect(env.post).toHaveBeenCalledExactlyOnceWith("/api/env-vars", expect.objectContaining({
    json: { projectId: "p1", key: "STRIPE_SECRET_KEY", value: key },
  }));
  expect(host.querySelector("textarea")!.value).toBe("Take payments with STRIPE_SECRET_KEY");
  expect(document.activeElement).toBe(host.querySelector("textarea"));
  expect(button()).toBeUndefined();
  expect(JSON.stringify(vi.mocked(toast.success).mock.calls)).not.toContain(key);
});

it("keeps a variable the project already has", async () => {
  env.vars = [{ key: "STRIPE_SECRET_KEY" }];
  await type(key);
  await press();
  expect(env.post.mock.calls[0][1].json.key).toBe("STRIPE_SECRET_KEY_2");
});

it("waits for the list of variables, so none is replaced", async () => {
  env.vars = undefined;
  await type(key);
  expect(button()!.disabled).toBe(true);
});

it("keeps what is typed while the key is stored", async () => {
  let done = () => {};
  env.post.mockReturnValue(new Promise<void>((resolve) => { done = resolve; }));
  await type(`Use ${key}`);
  await press();
  expect(button()!.disabled).toBe(true);
  await type(`Use ${key} for payments`);
  await act(async () => done());
  expect(readChatDraft(draftKey).text).toBe("Use STRIPE_SECRET_KEY for payments");
});

it("keeps the message when storing fails, says so, and shows or saves the key nowhere", async () => {
  const logged = vi.spyOn(console, "error").mockImplementation(() => {});
  env.post.mockRejectedValue(new Error(`request with ${key}`));
  await type(`Use ${key}`);
  await press();
  expect(readChatDraft(draftKey).text).toBe(`Use ${key}`);
  expect(button()!.disabled).toBe(false);
  expect(toast.error).toHaveBeenCalledOnce();
  expect(JSON.stringify(vi.mocked(toast.error).mock.calls)).not.toContain(key);
  expect(logged).not.toHaveBeenCalled();
  expect(JSON.stringify({ ...localStorage })).not.toContain(key);
});
