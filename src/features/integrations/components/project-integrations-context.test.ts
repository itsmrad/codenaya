// @vitest-environment happy-dom
import { act, createElement, type ComponentProps } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { ProjectIntegrationsProvider, useProjectIntegrations } from "./project-integrations-context";
import type { Id } from "../../../../convex/_generated/dataModel";

const url = vi.hoisted(() => ({ query: "", replace: vi.fn() }));
vi.mock("next/navigation", () => ({
  usePathname: () => "/projects/p1",
  useRouter: () => ({ replace: url.replace }),
  useSearchParams: () => new URLSearchParams(url.query),
}));
vi.mock("../hooks/use-integrations", () => ({ useUserConnections: () => [] }));

const OpenButton = () => {
  const { openIntegrations } = useProjectIntegrations();
  return createElement("button", { id: "open", onClick: () => openIntegrations("github") }, "Open");
};
const bodyLoads = (load: () => object) => vi.doMock("./project-integrations-body", load);
const Body = ({ requestedId }: { requestedId?: string | null }) => createElement("input", { "aria-label": `Search ${requestedId}` });

let root: Root;
const render = () => act(async () => root.render(
  createElement(
    ProjectIntegrationsProvider,
    { projectId: "p1" as Id<"projects"> } as ComponentProps<typeof ProjectIntegrationsProvider>,
    createElement(OpenButton),
  ),
));
const press = (button: Element | null | undefined) => act(async () => (button as HTMLElement).click());
const dialog = () => document.querySelector('[role="dialog"]');
/** Waits for an import to land, and for React to show it. */
const shows = (find: () => Element | null | undefined) => vi.waitFor(async () => {
  await act(async () => {});
  expect(find()).toBeTruthy();
});
const search = (id: string) => () => document.querySelector(`[aria-label="Search ${id}"]`);
const tryAgain = () => [...document.querySelectorAll("button")].find((button) => button.textContent === "Try again");

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.resetModules();
  url.query = "";
  url.replace.mockClear();
  root = createRoot(document.body.appendChild(document.createElement("div")));
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  vi.doUnmock("./project-integrations-body");
  vi.unstubAllGlobals();
});

it("loads the catalog only when the dialog opens, inside a dialog that is already up", async () => {
  let arrive = () => {};
  const load = vi.fn(async () => {
    await new Promise<void>((resolve) => { arrive = resolve; });
    return { ProjectIntegrationsBody: Body };
  });
  bodyLoads(load);
  await render();
  expect(dialog()).toBeNull();
  expect(load).not.toHaveBeenCalled();

  await press(document.querySelector("#open"));
  const opened = dialog();
  expect(opened?.textContent).toContain("Connect services and link them to this project.");
  expect(opened?.textContent).toContain("Loading integrations...");
  expect(opened?.contains(document.activeElement)).toBe(true);

  await vi.waitFor(() => expect(load).toHaveBeenCalled());
  arrive();
  await shows(search("github"));
  expect(dialog()).toBe(opened);
  expect(opened?.contains(document.activeElement)).toBe(true);
});

it("opens on the provider in the URL", async () => {
  url.query = "integrations=supabase";
  bodyLoads(() => ({ ProjectIntegrationsBody: Body }));
  await render();
  await shows(search("supabase"));
});

it("says so when the load fails, and can try again", async () => {
  bodyLoads(() => { throw new Error("chunk"); });
  await render();
  await press(document.querySelector("#open"));
  await shows(tryAgain);
  expect(dialog()?.querySelector('[role="alert"]')?.textContent).toContain("Couldn't load the integrations.");

  bodyLoads(() => ({ ProjectIntegrationsBody: Body }));
  await press(tryAgain());
  await shows(search("github"));
});
