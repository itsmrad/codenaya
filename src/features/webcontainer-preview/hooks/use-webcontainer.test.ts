// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const container = vi.hoisted(() => ({
  commands: [] as string[],
  installExit: 0,
  ready: [] as ((port: number, url: string) => void)[],
}));
vi.mock("@webcontainer/api", () => ({
  WebContainer: {
    boot: async () => ({
      fs: { mkdir: async () => {}, readdir: async () => [], rm: async () => {}, writeFile: async () => {} },
      mount: async () => {},
      on: (_event: string, listener: (port: number, url: string) => void) => { container.ready.push(listener); },
      spawn: async (command: string, args: string[]) => {
        container.commands.push([command, ...args].join(" "));
        if (args[0] === "run") container.ready.at(-1)!(5173, "https://app.example");
        return { output: new ReadableStream(), exit: Promise.resolve(container.installExit), kill: () => {} };
      },
    }),
  },
}));

import type { Doc, Id } from "../../../../convex/_generated/dataModel";
import { useWebContainer } from "./use-webcontainer";

const file = (name: string, content: string): Doc<"files"> => ({
  _id: name as Id<"files">, _creationTime: 1, projectId: "p" as Id<"projects">, name, type: "file", content, updatedAt: 1,
});
const project = (dependencies: Record<string, string>, app = "one") => [
  file("package.json", JSON.stringify({ dependencies })),
  file("app.js", app),
];

const Probe = ({ files }: { files: Doc<"files">[] }) => useWebContainer({ files, enabled: true }).status;
const status = () => document.body.textContent;
let root: ReturnType<typeof createRoot>;
const show = async (files: Doc<"files">[]) => {
  await act(async () => root.render(createElement(Probe, { files })));
  // The sync's debounce, then the boot it may start.
  await act(async () => { await vi.advanceTimersByTimeAsync(500); });
  await act(async () => { await vi.advanceTimersByTimeAsync(0); });
};
const installs = () => container.commands.filter((command) => command === "npm install").length;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers();
  container.commands = [];
  container.installExit = 0;
  root = createRoot(document.body.appendChild(document.createElement("div")));
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("installs again when the packages change, not on any other edit", async () => {
  await show(project({ react: "19" }));
  expect(status()).toBe("running");
  await show(project({ react: "19" }, "two"));
  expect(installs()).toBe(1);

  await show(project({ react: "19", zod: "4" }, "two"));
  expect(installs()).toBe(2);
  expect(status()).toBe("running");
  await show(project({ react: "19", zod: "4" }, "three"));
  expect(installs()).toBe(2);
});

it("tries a failed install again once its packages change", async () => {
  container.installExit = 1;
  await show(project({ nope: "1" }));
  expect(status()).toBe("error");
  await show(project({ nope: "1" }, "two"));
  expect(installs()).toBe(1);

  container.installExit = 0;
  await show(project({ react: "19" }, "two"));
  expect(installs()).toBe(2);
  expect(status()).toBe("running");
});
