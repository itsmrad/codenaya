// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, hydrateRoot, type Root } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { UserMenu } from "@/components/user-menu";

// Loaded up front, so the user menu's lazy import resolves at once.
import "./report-problem-dialog-impl";

vi.mock("convex/react", () => ({
  useQuery: () => undefined,
  useMutation: () => async () => "http://test/upload",
}));
vi.mock("@clerk/nextjs", async () => {
  const { createElement: h } = await import("react");
  type Props = { children?: React.ReactNode; label?: string; onClick?: () => void };
  const UserButton = ({ children }: Props) => h("div", null, h("button", null, "Avatar"), children);
  UserButton.MenuItems = ({ children }: Props) => h("div", null, children);
  UserButton.Link = function Link() {
    return null;
  };
  UserButton.Action = ({ label, onClick }: Props) => h("button", { onClick }, label);
  return { UserButton };
});

const request = vi.fn<(url: string, init: RequestInit) => Promise<Response>>();

let host: HTMLDivElement;
let root: Root;
/** Lets the dialog mount, unmount and hand focus on. */
const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 20)));
const button = (name: string) => {
  const found = [...document.querySelectorAll("button")].find(
    (element) => (element.getAttribute("aria-label") ?? element.textContent?.trim()) === name,
  );
  if (!found) throw new Error(`No button "${name}"`);
  return found;
};
const press = async (name: string) => {
  await act(async () => button(name).click());
  await settle();
};
const escape = async () => {
  await act(async () => void document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
  await settle();
};
const dialog = () => document.querySelector('[role="dialog"]');
const fillIn = async (text: string) => {
  const field = document.getElementById("report-message") as HTMLTextAreaElement;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, text);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
};
const attach = async (file: File) => {
  const input = document.getElementById("report-picture") as HTMLInputElement;
  Object.defineProperty(input, "files", { configurable: true, value: [file] });
  await act(async () => void input.dispatchEvent(new Event("change", { bubbles: true })));
};
const sentReport = () => {
  const call = request.mock.calls.find(([url]) => url === "/api/feedback");
  return JSON.parse(call![1].body as string);
};

beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", request);
  request.mockReset().mockImplementation(async () => Response.json({ storageId: "s1" }));
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  await act(async () => root.render(createElement(UserMenu, { avatarClassName: "size-7" })));
  await press("Report a problem");
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

test("removing Project ID also drops Page", async () => {
  window.history.replaceState({}, "", "/projects/abc123");
  await act(async () => root.unmount());
  root = createRoot(host);
  await act(async () => root.render(createElement(UserMenu, { avatarClassName: "size-7" })));
  await press("Report a problem");
  await fillIn("Blank preview");
  await press("Remove Project ID");
  await press("Send report");

  expect(sentReport().details).not.toHaveProperty("projectId");
  expect(sentReport().details).not.toHaveProperty("page");
});

test("a removed detail is not sent", async () => {
  await fillIn("Blank preview");
  await press("Remove Browser");
  await press("Send report");

  expect(sentReport()).toEqual({
    message: "Blank preview",
    details: expect.not.objectContaining({ browser: expect.anything() }),
    requestId: expect.any(String),
  });
  expect(sentReport().details).toHaveProperty("page");
  expect(dialog()).toBeNull();
});

test("a retry after a lost reply reuses the same request id", async () => {
  request.mockImplementation(async (url) => {
    if (url === "/api/feedback") throw new Error("offline");
    return Response.json({ storageId: "s1" });
  });
  await fillIn("Blank preview");
  await press("Send report");
  const first = sentReport().requestId;
  expect(first).toEqual(expect.any(String));

  request.mockImplementation(async () => Response.json({ ok: true }));
  await press("Send report");
  const ids = request.mock.calls
    .filter(([url]) => url === "/api/feedback")
    .map(([, init]) => JSON.parse(init.body as string).requestId);
  expect(ids).toEqual([first, first]);
});

test("closing hands focus back to the user menu", async () => {
  await escape();
  expect(dialog()).toBeNull();
  expect(document.activeElement).toBe(button("Avatar"));
});

test("while sending, nothing can be closed or removed, and a failure is shown", async () => {
  let fail = () => {};
  request.mockImplementation(() => new Promise((_resolve, reject) => (fail = () => reject(new Error("offline")))));
  await fillIn("Blank preview");
  await press("Send report");

  await escape();
  expect(dialog()).not.toBeNull();
  expect(dialog()?.querySelector("fieldset")?.disabled).toBe(true);
  expect(() => button("Close")).toThrow();

  await act(async () => fail());
  expect(dialog()?.textContent).toContain("Could not send the report");
  expect(dialog()?.querySelector("fieldset")?.disabled).toBe(false);
});

test("uploads a redrawn copy of the picture, not the file with its metadata", async () => {
  vi.stubGlobal("createImageBitmap", async () => ({ width: 8000, height: 4000, close: () => {} }));
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({ drawImage: () => {} } as never);
  const copy = new Blob(["pixels"], { type: "image/jpeg" });
  let size: number[] = [];
  vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation(function (this: HTMLCanvasElement, done) {
    size = [this.width, this.height];
    done(copy);
  });

  await fillIn("Blank preview");
  await attach(new File(["pixels and a location"], "photo.jpg", { type: "image/jpeg" }));
  await press("Send report");

  expect(request.mock.calls[0]).toEqual(["http://test/upload", expect.objectContaining({ body: copy })]);
  expect(size).toEqual([4096, 2048]);
  expect(sentReport().pictureId).toBe("s1");
});

test("a picture that cannot be redrawn is not sent at all", async () => {
  vi.stubGlobal("createImageBitmap", async () => Promise.reject(new Error("corrupt")));

  await fillIn("Blank preview");
  await attach(new File(["junk"], "photo.png", { type: "image/png" }));
  await press("Send report");

  expect(request).not.toHaveBeenCalled();
  expect(dialog()?.textContent).toContain("Could not prepare this picture");
});

test("the menu's button waits for hydration", async () => {
  await act(async () => root.unmount());
  const menu = createElement(UserMenu, { avatarClassName: "size-7" });
  host.innerHTML = renderToString(menu);
  expect(host.textContent).not.toContain("Avatar");

  const recovered = vi.fn();
  await act(async () => void (root = hydrateRoot(host, menu, { onRecoverableError: recovered })));
  expect(button("Avatar")).toBeTruthy();
  expect(recovered).not.toHaveBeenCalled();
});
