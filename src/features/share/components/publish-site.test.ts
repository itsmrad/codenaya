// @vitest-environment happy-dom
import { getFunctionName } from "convex/server";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import type { Id } from "../../../../convex/_generated/dataModel";
import { PublishSitePanel } from "./publish-site";

const mocks = vi.hoisted(() => ({ hosting: undefined as unknown, variables: [] as object[], fetch: vi.fn(), disconnect: vi.fn() }));
vi.mock("convex/react", () => ({
  useQuery: (fn: never) => ({
    "hosting:get": mocks.hosting,
    "envVars:listEnvVars": mocks.variables,
    "projects:getById": { name: "Lemon & Co. Café" },
  })[getFunctionName(fn)],
  useMutation: () => mocks.disconnect,
}));
vi.mock("@/features/security/components/security-scan-dialog", () => ({
  SecurityScanDialog: ({ pending }: { pending: { findings: object[]; proceed: () => void } | null }) =>
    pending && createElement("button", { type: "button", onClick: pending.proceed }, `Continue with ${pending.findings.length}`),
}));

const account = { accountName: "Mine", maskedPreview: "••••1234" };
const site = {
  hostProjectName: "shop", state: "ready", startedAt: 1, sendsSecrets: false, inThisAccount: true,
  live: { address: "https://shop.vercel.app", at: 1 },
};
let host: HTMLDivElement;
let root: Root;

const draw = () => act(async () => root.render(createElement(PublishSitePanel, { projectId: "p1" as Id<"projects"> })));
const button = (name: string) => [...host.querySelectorAll("button")].find(({ textContent }) => textContent === name)!;
const click = (name: string) => act(async () => button(name).click());
const type = (input: HTMLInputElement, value: string) => act(async () => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
});
const reply = (body: object, status = 200) => async () => new Response(JSON.stringify(body), { status });
const sent = (index = 0) => ({ url: mocks.fetch.mock.calls[index][0], body: JSON.parse(mocks.fetch.mock.calls[index][1].body) });

beforeEach(() => {
  vi.useFakeTimers({ now: 1_000 });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", mocks.fetch.mockReset().mockImplementation(reply({})));
  mocks.hosting = { account, site: null };
  mocks.variables = [{ key: "VITE_URL", visibility: "public" }, { key: "DB_PASSWORD", visibility: "secret" }];
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test("before connecting it asks only for the token, and for the team when there are several", async () => {
  mocks.hosting = { account: null, site: null };
  await draw();
  expect(button("Publish")).toBeUndefined();
  await type(host.querySelector("input")!, " tok ");
  mocks.fetch.mockImplementation(reply({ teams: [{ id: "t2", name: "Two" }, { id: "t1", name: "One" }] }));
  await click("Connect Vercel");
  expect(sent()).toEqual({ url: "/api/hosting/connect", body: { token: "tok" } });
  expect(host.textContent).toContain("Team to publish to");
  await click("Connect Vercel");
  expect(sent(1).body).toEqual({ token: "tok", teamId: "t2" });
});

test("shows what goes public and sends no secrets unless asked", async () => {
  await draw();
  expect(host.textContent).toContain("What goes public");
  expect(host.textContent).toContain("VITE_URL");
  await click("Publish");
  expect(sent()).toEqual({ url: "/api/hosting/publish", body: { projectId: "p1", sendSecrets: false, name: "lemon-co-cafe" } });
  await act(async () => host.querySelector<HTMLButtonElement>('[role="switch"]')!.click());
  await click("Publish");
  expect(sent(1).body.sendSecrets).toBe(true);
});

test("a finding opens the security check, and going on accepts just that one", async () => {
  await draw();
  mocks.fetch.mockImplementationOnce(reply({ error: "x", code: "secrets_found", findings: [{ id: "f1" }] }, 409));
  await click("Publish");
  expect(mocks.fetch).toHaveBeenCalledTimes(1);
  await click("Continue with 1");
  expect(sent(1).body.acceptedFindings).toEqual({ ids: ["f1"], tooLarge: false });
});

test("a published site shows its address and updates in one press, without a name", async () => {
  mocks.hosting = { account, site };
  await draw();
  expect(host.querySelector<HTMLAnchorElement>('a[href="https://shop.vercel.app"]')).not.toBeNull();
  await click("Publish update");
  expect(sent().body).toEqual({ projectId: "p1", sendSecrets: false });
});

test("a failed update says so once and that the old version stays", async () => {
  mocks.hosting = { account, site: { ...site, state: "failed", errorCode: "host_limit" } };
  mocks.fetch.mockImplementation(reply({ error: "Your Vercel account is at its limit. Try again later", code: "host_limit" }, 502));
  await draw();
  await click("Publish update");
  expect(host.querySelectorAll('[role="alert"]')).toHaveLength(1);
  expect(host.querySelector('[role="alert"]')!.textContent).toContain("Visitors still see the version before.");
});

test("asks how the build goes every five seconds, through an outage, and stops at a refusal or when closed", async () => {
  mocks.hosting = { account, site: { ...site, state: "building" } };
  await draw();
  expect(button("Publish update").disabled).toBe(true);
  const wait = () => act(() => vi.advanceTimersByTimeAsync(5_000));
  await wait();
  expect(sent()).toEqual({ url: "/api/hosting/status", body: { projectId: "p1" } });
  mocks.fetch.mockImplementation(reply({ error: "Away", code: "host_unreachable" }, 502));
  await wait();
  await wait();
  expect(mocks.fetch).toHaveBeenCalledTimes(3);
  expect(host.textContent).not.toContain("Away");
  mocks.fetch.mockImplementation(reply({ error: "Bad token", code: "token_rejected" }, 400));
  await wait();
  expect(host.textContent).toContain("Bad token");
  await wait();
  expect(mocks.fetch).toHaveBeenCalledTimes(4);
});
