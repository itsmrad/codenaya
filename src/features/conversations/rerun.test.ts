import { expect, it } from "vitest";

import { contextText, documentContext } from "./attached-documents";
import { asQuote } from "./quote";
import { MAX_REPLACED_MESSAGES, isRerunRefusal, rerunOf } from "./rerun";
import { CONTINUE_MESSAGE } from "./run-progress";

type Row = Parameters<typeof rerunOf>[0][number];
const row = (_id: string, _creationTime: number, role: Row["role"], more: Partial<Row> = {}): Row =>
  ({ _id, _creationTime, role, content: _id, ...more });
const image = (id: string) => id as NonNullable<Row["images"]>[number];

// As the chat lists them: what was added to a run comes before its reply.
const chat = [
  row("u1", 1, "user"), row("a1", 2, "assistant"),
  row("u2", 3, "user", { images: [image("p1")] }),
  row("added", 5, "user", { steeredInto: "a2", images: [image("p2")] }),
  row("a2", 4, "assistant", { mode: "plan" }),
];
const checkpoints = new Map([["a1", "c1"], ["a2", "c2"]]);
const of = (id: string, messages = chat) => rerunOf(messages, id, (replyId) => checkpoints.get(replyId));

it("sends the request with what was added to its run, in the reply's mode", () => {
  expect(of("u2")).toEqual({
    content: "u2\n\nadded", images: ["p1", "p2"], elements: [], mode: "plan", replyId: "a2", startedGoal: false, later: 0,
    replace: { messageId: "u2", checkpointId: "c2", lastSeenId: "added" },
  });
});

it("replaces everything after an earlier request, and leaves what was added to later runs out of it", () => {
  expect(of("u1")).toMatchObject({
    content: "u1", images: [], later: 1, replace: { messageId: "u1", checkpointId: "c1", lastSeenId: "added" },
  });
});

it("says when there is no checkpoint, so the files stay", () => {
  expect(rerunOf(chat, "u2", () => undefined)?.replace.checkpointId).toBeNull();
});

it("offers nothing for a reply, an added message, an unknown one, or one too far back", () => {
  for (const id of ["a1", "added", "gone"]) expect(of(id)).toBeNull();
  const long = [...chat, ...Array.from({ length: MAX_REPLACED_MESSAGES }, (_, i) => row(`x${i}`, 10 + i, "assistant"))];
  expect(of("u1", long)).toBeNull();
});

it("knows its refusals", () => {
  expect(isRerunRefusal("rerun_busy")).toBe(true);
  expect(isRerunRefusal(undefined)).toBe(false);
});

it("runs a Continue message again with what went along with it", () => {
  const stopped = [
    row("u1", 1, "user", { images: [image("p1")] }), row("a1", 2, "assistant"),
    row("u2", 3, "user", { content: CONTINUE_MESSAGE, images: [image("p1")] }), row("a2", 4, "assistant"),
  ];
  expect(of("u2", stopped)).toMatchObject({ content: CONTINUE_MESSAGE, images: ["p1"], later: 0, replace: { checkpointId: "c2" } });
});

it("keeps a quote and a document whole next to what was added", () => {
  const content = `${contextText(documentContext("a.csv", "a,b\n1,2\n"))}\n\n${asQuote("Blue")}\n\nUse it`;
  const messages = chat.map((message) => (message._id === "u2" ? { ...message, content } : message));
  expect(of("u2", messages)?.content).toBe(`${content}\n\nadded`);
});

it("knows the message that started a goal from its later rounds", () => {
  const rounds = [
    row("u1", 1, "user"), row("a1", 2, "assistant", { goalId: "g1" }),
    row("u2", 3, "user"), row("a2", 4, "assistant", { goalId: "g1" }),
    row("u3", 5, "user"), row("a3", 6, "assistant"),
  ];
  expect(["u1", "u2", "u3"].map((id) => of(id, rounds)?.startedGoal)).toEqual([true, false, false]);
});
