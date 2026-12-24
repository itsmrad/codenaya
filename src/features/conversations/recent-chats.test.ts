import { expect, it } from "vitest";

import { orderRecentChats, recentChatStatus } from "./recent-chats";

const chat = (id: string, updatedAt: number, state: { running?: boolean; paused?: boolean; approvalExpiresAt?: number } = {}) => ({
  id, updatedAt, running: false, paused: false, ...state,
});

it("puts chats that need the owner first, then running ones, then the newest", () => {
  const chats = [
    chat("old", 1),
    chat("new", 9),
    chat("running", 3, { running: true }),
    chat("paused", 2, { paused: true }),
    chat("asks", 1, { running: true, approvalExpiresAt: 200 }),
    chat("asks-newer", 4, { running: true, approvalExpiresAt: 200 }),
  ];
  expect(orderRecentChats(chats, 100).map(({ id }) => id)).toEqual(["asks-newer", "asks", "paused", "running", "new", "old"]);
});

it("stops calling a question waiting once it has expired", () => {
  const asks = chat("asks", 1, { running: true, approvalExpiresAt: 200 });
  expect(recentChatStatus(asks, 199)).toBe("needsYou");
  expect(recentChatStatus(asks, 200)).toBe("running");
});
