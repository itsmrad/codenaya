// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, hydrateRoot, type Root } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { DashboardNavbar } from "./dashboard-navbar";

const auth = vi.hoisted(() => ({ isSignedIn: undefined as boolean | undefined }));
vi.mock("@clerk/nextjs", () => ({ useAuth: () => auth }));
vi.mock("@/components/app-navbar", () => ({ AppNavbar: () => createElement("header") }));

let host: HTMLElement;
let root: Root | undefined;
const hasHeader = () => host.querySelector("header") !== null;
const clerkSays = async (isSignedIn: boolean | undefined) => {
  auth.isSignedIn = isSignedIn;
  await act(async () => root!.render(createElement(DashboardNavbar)));
};

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  auth.isSignedIn = undefined;
  host = document.body.appendChild(document.createElement("div"));
});
afterEach(async () => {
  await act(async () => root?.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

it("stays up from the server's HTML until Clerk has loaded", async () => {
  host.innerHTML = renderToString(createElement(DashboardNavbar));
  const header = host.querySelector("header");
  expect(header).not.toBeNull();
  await act(async () => { root = hydrateRoot(host, createElement(DashboardNavbar)); });
  expect(hasHeader()).toBe(true);
  await clerkSays(true);
  expect(host.querySelector("header")).toBe(header);
  await clerkSays(false);
  expect(hasHeader()).toBe(false);
});

it("never shows for a signed-out visitor who follows a link to the home page", async () => {
  root = createRoot(host);
  await clerkSays(undefined);
  expect(hasHeader()).toBe(false);
  await clerkSays(false);
  expect(hasHeader()).toBe(false);
});

it("shows at once for a signed-in visitor who follows a link to the dashboard", async () => {
  root = createRoot(host);
  await clerkSays(true);
  expect(hasHeader()).toBe(true);
});
