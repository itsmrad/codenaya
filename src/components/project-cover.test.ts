// @vitest-environment happy-dom
import { createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot, hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";

import { coverImage } from "./cover-art";
import { ProjectCover } from "./project-cover";

const covers = (...seeds: string[]) => seeds.map((seed) => createElement(ProjectCover, { key: seed, seed }));
const setup = () => {
  const host = document.body.appendChild(document.createElement("div"));
  return { host, pictures: () => [...host.querySelectorAll<HTMLElement>(".project-cover")].map((cover) => cover.style.backgroundImage) };
};
const holds = (picture: string, seed: string) => expect(picture).toContain(coverImage(seed));

afterEach(() => document.body.replaceChildren());

it("shows the page first and draws the covers after it", async () => {
  const { host, pictures } = setup();
  const root = createRoot(host);
  flushSync(() => root.render(covers("a", "b")));
  expect(pictures()).toEqual(["", ""]);
  await vi.waitFor(() => expect(pictures()).not.toContain(""));
  pictures().forEach((picture, i) => holds(picture, ["a", "b"][i]));

  // A new project leaves the other pictures alone.
  flushSync(() => root.render(covers("new", "a", "b")));
  expect(pictures()[0]).toBe("");
  holds(pictures()[1], "a");
  holds(pictures()[2], "b");
  await vi.waitFor(() => holds(pictures()[0], "new"));
  root.unmount();
});

it("shows a cover it has drawn before at once", () => {
  coverImage("known");
  const { host, pictures } = setup();
  const root = createRoot(host);
  flushSync(() => root.render(covers("known")));
  holds(pictures()[0], "known");
  root.unmount();
});

it("hydrates the server's picture without a mismatch", async () => {
  const { host, pictures } = setup();
  // Its own copy, as on a real server: this side has not drawn the picture yet.
  vi.resetModules();
  const server = await import("./project-cover");
  host.innerHTML = renderToString(createElement(server.ProjectCover, { seed: "served" }));
  const sent = pictures();
  expect(sent[0]).toContain("url(");
  const onRecoverableError = vi.fn();
  const error = vi.spyOn(console, "error").mockImplementation(() => {});
  const root = hydrateRoot(host, createElement(ProjectCover, { seed: "served" }), { onRecoverableError });
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(pictures()).toEqual(sent);
  holds(sent[0], "served");
  expect(onRecoverableError).not.toHaveBeenCalled();
  expect(error).not.toHaveBeenCalled();
  root.unmount();
});
