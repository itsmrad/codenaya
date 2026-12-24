import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";

import { GithubLinkNotice } from "./github-link-notice";
import { GithubNotLinkedAlert } from "./github-not-linked-alert";

const state = vi.hoisted(() => ({ externalAccounts: [] as unknown[], importWaits: false }));
vi.mock("@clerk/nextjs", () => ({ useUser: () => ({ user: { externalAccounts: state.externalAccounts } }) }));
vi.mock("react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react")>()),
  // Static markup only ever shows the server's snapshot.
  useSyncExternalStore: () => state.importWaits,
}));

const github = (status: string, code?: string) => ({ provider: "github", verification: { status, error: code ? { code } : null } });
const notice = () => renderToStaticMarkup(createElement(GithubLinkNotice));
const alert = () => renderToStaticMarkup(createElement(GithubNotLinkedAlert, { description: "This repository is private." }));

beforeEach(() => {
  state.externalAccounts = [];
  state.importWaits = false;
});

it("says nothing on the account page until there is a way on", () => {
  expect(notice()).toBe("");
  state.importWaits = true;
  expect(notice()).toBe("");
  state.externalAccounts = [github("verified")];
  expect(notice()).toMatch(/GitHub is connected.*href="\/".*Continue the import/);
  state.importWaits = false;
  expect(notice()).toBe("");
});

it("explains a failed attempt on the account page and where GitHub is needed", () => {
  state.externalAccounts = [github("failed", "external_account_exists")];
  expect(notice()).toContain("another Codenaya account");
  expect(alert()).toMatch(/GitHub didn&#x27;t connect.*another Codenaya account.*Connect GitHub/);
});

it("tells a missing sign-in from one GitHub no longer accepts", () => {
  expect(alert()).toMatch(/GitHub account not connected.*This repository is private\./);
  state.externalAccounts = [github("verified")];
  expect(alert()).toMatch(/connected again.*remove GitHub under Connected accounts/);
});
