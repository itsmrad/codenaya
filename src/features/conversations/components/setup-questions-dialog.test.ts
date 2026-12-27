// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const post = vi.hoisted(() => vi.fn());
vi.mock("ky", () => ({ default: { post: (...args: unknown[]) => post(...args) }, HTTPError: class extends Error {} }));
vi.mock("next/navigation", () => ({ usePathname: () => window.location.pathname }));
// Loaded at once here, on demand in the app.
vi.mock("next/dynamic", async () => {
  const { BlueprintEditor } = await import("./blueprint-editor");
  return { default: () => BlueprintEditor };
});

import { setupQuestionFor } from "../setup-questions";
import { SetupQuestionsDialog, askSetupQuestions, forgetSetup } from "./setup-questions-dialog";

const DRAFT = { pages: [{ name: "Orders", about: "See orders" }, { name: "Products", about: "" }], data: [{ name: "Order", about: "date" }] };

let root: Root;
const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 30)));
const button = (name: string) =>
  [...document.querySelectorAll("button")].find((el) => (el.getAttribute("aria-label") ?? el.textContent) === name);
const click = async (name: string) => {
  const found = button(name);
  if (!found) throw new Error(`no button ${name}`);
  await act(async () => found.click());
  await settle();
};
const field = (label: string) =>
  document.querySelector<HTMLInputElement | HTMLTextAreaElement>(`[aria-label="${label}"]`) ??
  ([...document.querySelectorAll("label")].find((el) => el.textContent === label)?.control as HTMLInputElement | null | undefined) ?? null;
const title = () => document.querySelector("[data-setup-title]");
const type = async (label: string, value: string) => {
  const el = field(label)!;
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  await act(async () => {
    Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
};
/** Opens the window; gives back how to read what came of it. */
const open = async (extra?: Partial<Parameters<typeof askSetupQuestions>[0]>) => {
  let outcome: unknown = "open";
  await act(async () => {
    void askSetupQuestions({ question: setupQuestionFor("make me a website"), prompt: "a CRM", owner: 1, ...extra }).then((value) => { outcome = value; });
  });
  await settle();
  return () => outcome;
};
const escape = async () => {
  await act(async () => document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
  await settle();
};

beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  post.mockReset();
  post.mockReturnValue({ json: async () => structuredClone(DRAFT) });
  forgetSetup();
  const host = document.createElement("div");
  document.body.replaceChildren(host);
  root = createRoot(host);
  await act(async () => root.render(createElement(SetupQuestionsDialog)));
});
afterEach(async () => {
  // An ask left open would open again in the next test.
  await escape();
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});

it("asks for no draft until the button is pressed, then puts the focus on its first row and says it is ready", async () => {
  await open();
  expect(post).not.toHaveBeenCalled();
  await click("My shop or business");
  await click("Plan pages first");
  expect(post.mock.calls[0][1].json.prompt).toBe("a CRM\n\nDecisions from setup:\n- What it is for: My shop or business");
  expect(document.activeElement).toBe(field("Page 1: name"));
  expect(document.querySelector("p[role=status]")!.textContent).toBe("The plan is ready: 2 pages and 1 kind of data.");
});

it("builds from the rows as edited, with the answer", async () => {
  const outcome = await open();
  await type("Or say it in your own words", "my bakery");
  await click("Plan pages first");
  await click("Remove Products");
  expect(document.activeElement).toBe(button("Add a page"));
  await click("Add a page");
  expect(document.activeElement).toBe(field("Page 2: name"));
  await type("Page 2: name", "Delivery schedule");
  expect(button("Style")).toBeUndefined();
  await click("Build this");
  expect(post).toHaveBeenCalledTimes(1);
  expect(outcome()).toEqual({
    answers: { purpose: "my bakery" },
    message: expect.stringMatching(/^a CRM\n\nDecisions from setup:\n- What it is for: my bakery\n\nBuild this plan:[^]*### Pages\n- \[ \] Orders: See orders\n- \[ \] Delivery schedule\n\n### Data\n- \[ \] Order: date$/),
  });
});

it("keeps what was typed on Esc, on the way back to the question and for the next start", async () => {
  const first = await open();
  await click("My shop or business");
  await click("Plan pages first");
  await type("Page 1: name", "Bakes");
  await click("Back to the question");
  expect(button("Start building")).toBeUndefined();
  await escape();
  expect(first()).toBeUndefined();

  await open();
  expect(button("My shop or business")!.getAttribute("aria-checked")).toBe("true");
  await click("Back to the plan");
  expect(field("Page 1: name")!.value).toBe("Bakes");
  expect(post).toHaveBeenCalledTimes(1);

  // For a changed message too, but never for another user.
  await open({ prompt: "a CRM for a bakery", plan: true, question: undefined });
  expect(field("Page 1: name")!.value).toBe("Bakes");
  expect(document.body.textContent).toContain("You wrote this plan for an earlier message.");
  await open({ owner: 2, plan: true, question: undefined });
  expect(field("Page 1: name")!.value).toBe("Orders");
});

it("asks before a new draft replaces edited rows, and keeps them when that draft fails", async () => {
  await open({ plan: true, question: undefined });
  await type("Page 1: name", "Bakes");
  await click("Draft again");
  expect(post).toHaveBeenCalledTimes(1);
  await click("Keep my changes");
  expect(field("Page 1: name")!.value).toBe("Bakes");

  post.mockReturnValueOnce({ json: async () => { throw new Error("offline"); } });
  await click("Draft again");
  await click("Replace them");
  expect(post).toHaveBeenCalledTimes(2);
  expect(document.querySelector("[role=alert]")!.textContent).toContain("Couldn't draft a plan");
  expect(field("Page 1: name")!.value).toBe("Bakes");
});

it("can be filled in by hand when no draft comes, and skipped while one is on its way", async () => {
  post.mockReturnValueOnce({ json: async () => { throw new Error("offline"); } });
  const byHand = await open({ plan: true, question: undefined });
  expect(button("Build this")!.disabled).toBe(true);
  await type("Page 1: name", "Home");
  await click("Build this");
  expect(byHand()).toMatchObject({ message: expect.stringContaining("- [ ] Home") });

  forgetSetup();
  post.mockReturnValueOnce({ json: () => new Promise(() => {}) });
  const skipped = await open({ plan: true, question: undefined });
  expect(document.querySelector("p[role=status]")!.textContent).toBe("Drafting your plan");
  await click("Skip, just build");
  expect(skipped()).toBeNull();
});

it("doesn't send a row that holds a key", async () => {
  const outcome = await open({ plan: true, question: undefined });
  await type("Page 1: what people do there", "ghp_abcdefghijklmnopqrstuvwxyz123456");
  await click("Build this");
  expect(outcome()).toBe("open");
  expect(document.querySelector("[role=alert]")!.textContent).toContain("This plan holds a key");
  expect(field("Page 1: name")!.value).toBe("Orders");
});

it("asks its one question, offers no look, and builds with the answer", async () => {
  const outcome = await open();
  expect(title()!.textContent).toBe("What is it for?");
  expect(document.activeElement).toBe(title());
  expect(document.querySelector("[aria-label=Style]")).toBeNull();
  await type("Or say it in your own words", "my bakery");
  await click("Start building");
  expect(outcome()).toEqual({ answers: { purpose: "my bakery" } });
});

it("picks nothing for a question they never saw, and builds without an answer after Esc", async () => {
  const planned = await open({ question: undefined, plan: true });
  await click("Build this");
  expect(planned()).toMatchObject({ answers: {} });
  forgetSetup();

  const seen = await open({ question: setupQuestionFor("a habit tracker") });
  expect(button("Only on this one, ready at once(recommended)")!.getAttribute("aria-checked")).toBe("true");
  await escape();
  expect(seen()).toBeNull();
});
