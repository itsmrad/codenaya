// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import type { Id } from "../../../../convex/_generated/dataModel";
import { useChatStore } from "../store/use-chat-store";
import { JumpToMessage } from "./jump-to-message";

const spies = vi.hoisted(() => ({ info: vi.fn(), stopScroll: vi.fn() }));
vi.mock("sonner", () => ({ toast: { info: spies.info } }));
vi.mock("use-stick-to-bottom", () => ({ useStickToBottomContext: () => ({ stopScroll: spies.stopScroll }) }));

const CHAT = "c1" as Id<"conversations">;
const target = { conversationId: CHAT, messageId: "m1" as Id<"messages"> };
const scrolled = vi.fn();
let root: Root;
const render = (conversationId: Id<"conversations">, loaded: boolean) =>
  act(async () => root.render(createElement(JumpToMessage, { conversationId, loaded })));

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.clearAllMocks();
  const message = document.body.appendChild(document.createElement("div"));
  message.id = "m1";
  message.scrollIntoView = scrolled;
  root = createRoot(document.body.appendChild(document.createElement("div")));
  useChatStore.setState({ jumpTarget: target });
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

it("waits for the right chat and its messages, then jumps once", async () => {
  await render("c0" as Id<"conversations">, true);
  await render(CHAT, false);
  expect(scrolled).not.toHaveBeenCalled();
  await render(CHAT, true);
  expect(spies.stopScroll).toHaveBeenCalledOnce();
  expect(scrolled).toHaveBeenCalledOnce();
  expect(useChatStore.getState().jumpTarget).toBeNull();
});

it("says so when the message is too far back", async () => {
  document.getElementById("m1")!.remove();
  await render(CHAT, true);
  expect(spies.info).toHaveBeenCalledOnce();
  expect(spies.stopScroll).not.toHaveBeenCalled();
});
