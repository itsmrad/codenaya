import { beforeEach, expect, test, vi } from "vitest";
import type { ReactElement } from "react";
import { toast } from "sonner";
import type { Id } from "../../../../convex/_generated/dataModel";
import { PublishDialog } from "./publish-dialog";

const mocks = vi.hoisted(() => ({ publish: vi.fn(), update: vi.fn(), states: [] as unknown[], cursor: 0 }));
vi.mock("react", async original => ({ ...await original<typeof import("react")>(),
  useState: (initial: unknown) => {
    const index = mocks.cursor++;
    if (!(index in mocks.states)) mocks.states[index] = initial;
    return [mocks.states[index], (value: unknown) => { mocks.states[index] = value; }];
  },
}));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock("../hooks/use-showcase", () => ({
  usePublish: () => mocks.publish, useUpdateEntry: () => mocks.update, useGenerateUploadUrl: () => async () => "https://upload.test",
}));
vi.mock("@/features/projects/hooks/use-files", () => ({ useFiles: () => [{ type: "file" }] }));
vi.mock("@/features/security/hooks/use-security-gate", () => ({
  useSecurityGate: () => ({ checking: false, guard: (run: (acknowledged: boolean) => Promise<void>) => run(false) }),
}));
vi.mock("@/features/security/components/security-scan-dialog", () => ({ SecurityScanDialog: () => null }));

type Element = ReactElement<Record<string, unknown>>;
function elements(node: unknown): Element[] {
  if (!node || typeof node !== "object" || !("props" in node)) return [];
  const element = node as Element;
  return [element, ...[element.props.children].flat(2).flatMap(elements)];
}
function render() {
  mocks.cursor = 0;
  return elements(PublishDialog({ open: true, onOpenChange: vi.fn(), projectId: "project" as Id<"projects">, projectName: "Site" }));
}
const find = (match: (element: Element) => boolean) => render().find(match)!.props;
const submit = () => find(element => element.props.children === "Publish");

beforeEach(() => { mocks.states = []; mocks.publish.mockReset(); });

test("Publish waits for the upload, and publishing again does not resend the used screenshot", async () => {
  let finish!: (value: unknown) => void;
  vi.stubGlobal("fetch", vi.fn(() => new Promise(resolve => { finish = resolve; })));
  (find(element => typeof element.props.onValueChange === "function").onValueChange as (value: string) => void)("tools");
  const input = find(element => element.props.type === "file");
  const upload = (input.onChange as (event: unknown) => Promise<void>)({ target: { files: [{ type: "image/png" }] } });
  await vi.waitFor(() => expect(finish).toBeDefined());
  expect(submit().disabled).toBe(true);
  finish({ ok: true, json: async () => ({ storageId: "image" }) });
  await upload;
  expect(submit().disabled).toBe(false);

  await (submit().onClick as () => Promise<void>)();
  await (submit().onClick as () => Promise<void>)();
  expect(mocks.publish.mock.calls.map(([args]) => args.previewImageId)).toEqual(["image", undefined]);
  vi.unstubAllGlobals();
});

test("a failed upload says so and keeps the earlier screenshot", async () => {
  const fetch = vi.fn()
    .mockResolvedValueOnce({ ok: true, json: async () => ({ storageId: "image" }) })
    .mockResolvedValueOnce({ ok: false, json: async () => ({}) });
  vi.stubGlobal("fetch", fetch);
  (find(element => typeof element.props.onValueChange === "function").onValueChange as (value: string) => void)("tools");
  const pick = () => (find(element => element.props.type === "file").onChange as (event: unknown) => Promise<void>)(
    { target: { files: [{ type: "image/png" }] } },
  );
  await pick();
  await pick();
  expect(toast.error).toHaveBeenCalledWith("Failed to upload image");
  await (submit().onClick as () => Promise<void>)();
  expect(mocks.publish.mock.calls[0][0].previewImageId).toBe("image");
  vi.unstubAllGlobals();
});

test("a keyboard can reach the screenshot upload", () => {
  // `hidden` takes the input out of the tab order, and its label can't be focused.
  expect(find(element => element.props.type === "file").className).toBe("sr-only");
});

test("a published entry fills the form in, and Update sends only what changed of the picture", async () => {
  const entry = {
    _id: "entry" as Id<"showcaseProjects">, title: "My site", description: "Words", category: "tools",
    techStack: ["react"], designStyle: [], previewUrl: "https://files.test/old", changed: true, unreadComments: 0,
  };
  const draw = (open: boolean) => {
    mocks.cursor = 0;
    return elements(PublishDialog({ open, onOpenChange: vi.fn(), projectId: "project" as Id<"projects">, projectName: "Site", entry }));
  };
  draw(false);
  draw(true); // sets the form
  const update = draw(true).find(element => element.props.children === "Update")!.props;
  await (update.onClick as () => Promise<void>)();
  expect(mocks.publish).not.toHaveBeenCalled();
  expect(mocks.update).toHaveBeenCalledWith({
    projectId: "project", title: "My site", description: "Words", category: "tools", techStack: ["react"], designStyle: [],
    previewImageId: undefined, acknowledgeSecretFindings: false,
  });
});
