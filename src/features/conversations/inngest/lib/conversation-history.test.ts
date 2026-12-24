import { describe, expect, it } from "vitest";

import { LOST_RUN_MESSAGE } from "../../agent-steps";
import { refusedRunReply } from "../../failed-run-reply";
import { keyFailureMessage } from "@/features/ai-providers/server/resolve-run-model";
import { AGENT_FAILURE_MESSAGE, DEFAULT_REPLY_MESSAGE, OLDER_REQUESTS_NOTE, OLDER_REQUESTS_REPLY, RUNNING_REPLY, UNFINISHED_REPLY, priorTurns } from "./conversation-history";

import { AI_NOT_CONFIGURED_MESSAGE } from "@/features/ai-providers/server/platform-model";
import { PROMO_REFUSAL_MESSAGES } from "@/features/promotions/github-promo";
import { DISPATCH_FAILED_MESSAGE } from "@/lib/message-processor";

type Status = "processing" | "completed" | "cancelled";

let next = 0;
const user = (content: string) => ({ _id: `u${next++}`, role: "user" as const, content });
const reply = (content: string, status: Status = "completed") => ({
  _id: `a${next++}`,
  role: "assistant" as const,
  content,
  status,
});

const unfinished = (content: string) => [
  { type: "text", role: "user", content },
  { type: "text", role: "assistant", content: UNFINISHED_REPLY },
];

describe("priorTurns", () => {
  it("puts older requests first, in one turn that says they are over", () => {
    const older = [{ content: "Build a todo app" }, { content: "Use blue", added: true as const }];
    expect(priorTurns([user("Add filters"), reply("Added."), user("Next")], "current", older)).toEqual([
      { type: "text", role: "user", content: `${OLDER_REQUESTS_NOTE}\n\n- Build a todo app\n- (added while you worked) Use blue` },
      { type: "text", role: "assistant", content: OLDER_REQUESTS_REPLY },
      { type: "text", role: "user", content: "Add filters" },
      { type: "text", role: "assistant", content: "Added." },
    ]);
  });

  it.each([
    AI_NOT_CONFIGURED_MESSAGE,
    ...Object.values(PROMO_REFUSAL_MESSAGES),
    DISPATCH_FAILED_MESSAGE,
  ])("keeps the request but not the failure text for %s", (content) => {
    expect(priorTurns([user("Try"), reply(content), user("Again")], "current")).toEqual([
      { type: "text", role: "user", content: "Try" },
      { type: "text", role: "assistant", content: UNFINISHED_REPLY },
    ]);
  });

  it("keeps the request and default reply when a successful run had no summary", () => {
    expect(priorTurns([user("Build a todo app"), reply(DEFAULT_REPLY_MESSAGE), user("Next")], "current")).toEqual([
      { type: "text", role: "user", content: "Build a todo app" },
      { type: "text", role: "assistant", content: DEFAULT_REPLY_MESSAGE },
    ]);
  });

  it("counts what was added during a run as part of its request, wherever it is stored", () => {
    const first = reply("Built it in blue.");
    const steer = { ...user("Use blue"), steeredInto: first._id };
    const expected = [
      { type: "text", role: "user", content: "Build a todo app\n\nUse blue" },
      { type: "text", role: "assistant", content: "Built it in blue." },
    ];
    expect(priorTurns([user("Build a todo app"), first, steer, user("Next")], "current")).toEqual(expected);
    // Its own request was too long ago to be read: nothing is left to answer.
    expect(priorTurns([first, steer, user("Next")], "current")).toEqual([]);
  });

  it("tells a question asked beside a run what goes on, and later runs only what was answered", () => {
    const build = reply("", "processing");
    const question = { ...user("Why?"), aside: true };
    const answer = { ...reply("", "processing"), aside: true };
    const steer = { ...user("Use blue"), steeredInto: build._id };
    const running = [
      { type: "text", role: "user", content: "Build a shop\n\nUse blue" },
      { type: "text", role: "assistant", content: RUNNING_REPLY },
    ];
    expect(priorTurns([user("Build a shop"), build, steer, question, answer], answer._id)).toEqual(running);

    const now = reply("", "processing");
    const later = (theirs: Status, content = "") => priorTurns(
      [user("Build a shop"), { ...build, content: "Built.", status: "completed" }, question, { ...answer, content, status: theirs }, user("Next"), now],
      now._id,
    ).map(({ content }) => content);
    expect(later("completed", "Because.")).toEqual(["Build a shop", "Built.", "Why?", "Because."]);
    // No work to go on with.
    expect(later("cancelled")).toEqual(["Build a shop", "Built."]);
    expect(later("processing")).toEqual(["Build a shop", "Built."]);
  });

  it("says what a run that ended early got done, and nothing for one that was undone", () => {
    const steps = [
      { id: "s1", kind: "tool" as const, tool: "writeFiles", targets: ["src/App.tsx"], status: "done" as const, startedAt: 0 },
    ];
    const replyTo = (extra: object) =>
      priorTurns([user("Build it"), { ...reply("", "cancelled"), steps, ...extra }, user("Continue")], "current")[1].content;
    expect(replyTo({})).toContain(UNFINISHED_REPLY);
    expect(replyTo({})).toContain("- Files it changed: src/App.tsx");
    expect(replyTo({ ending: "undone" })).toBe(UNFINISHED_REPLY);
    const limit = replyTo({ status: "completed", content: "Half of it.", ending: "step_limit" });
    expect(limit).toMatch(/^Half of it\.\n\n/);
    expect(limit).toContain("src/App.tsx");
    expect(replyTo({ status: "completed", content: "Half of it.", ending: "run_limit" })).toBe(limit);
    expect(replyTo({ status: "completed", content: "All done." })).toBe("All done.");
  });

  it("returns earlier turns in order, without the request this run answers", () => {
    const current = reply("", "processing");
    const messages = [
      user("Build a todo app"),
      reply("Built a todo app."),
      user("Add filters"),
      reply("Added filters."),
      user("Now make it dark"),
      current,
    ];

    expect(priorTurns(messages, current._id)).toEqual([
      { type: "text", role: "user", content: "Build a todo app" },
      { type: "text", role: "assistant", content: "Built a todo app." },
      { type: "text", role: "user", content: "Add filters" },
      { type: "text", role: "assistant", content: "Added filters." },
    ]);
  });

  it("keeps the requests of cancelled, failed, running and empty turns, without their replies", () => {
    const current = reply("", "processing");
    const messages = [
      user("Stopped"),
      reply("Half a reply", "cancelled"),
      user("Crashed"),
      reply(AGENT_FAILURE_MESSAGE),
      user("Lost"),
      reply(LOST_RUN_MESSAGE),
      user("Bad key"),
      reply(keyFailureMessage("Your Stub key was rejected by the provider.")),
      user("Refused"),
      reply(refusedRunReply("Project not found")),
      user("Still running"),
      reply("", "processing"),
      user("Kept"),
      reply("Done."),
      user("Now"),
      current,
    ];

    expect(priorTurns(messages, current._id)).toEqual([
      ...["Stopped", "Crashed", "Lost", "Bad key", "Refused", "Still running"].flatMap(unfinished),
      { type: "text", role: "user", content: "Kept" },
      { type: "text", role: "assistant", content: "Done." },
    ]);
  });

  it("keeps the original request when a stopped first run is followed by continue", () => {
    const current = reply("", "processing");
    const messages = [user("Build a pizzeria site"), reply("", "cancelled"), user("continue"), current];

    expect(priorTurns(messages, current._id)).toEqual(unfinished("Build a pizzeria site"));
  });

  // Runs recorded before setEnvVar was removed: their tool calls must not reach the model again.
  it("replays only reply text, never a historical setEnvVar call or its value", () => {
    const current = reply("", "processing");
    const stored = {
      ...reply("Stored your API URL."),
      steps: [{ id: "e", kind: "tool", tool: "setEnvVar", targets: ["API_URL"], status: "done", startedAt: 0 }],
      toolCalls: [{ name: "setEnvVar", input: { key: "API_URL", value: "CANARY_VALUE_123" } }],
    };
    const messages = [user("Set the API URL"), stored, user("Next"), current];

    const turns = priorTurns(messages, current._id);

    expect(turns).toEqual([
      { type: "text", role: "user", content: "Set the API URL" },
      { type: "text", role: "assistant", content: "Stored your API URL." },
    ]);
    expect(JSON.stringify(turns)).not.toMatch(/CANARY_VALUE_123|setEnvVar/);
  });

  it("drops a reply whose request fell outside the window, and keeps image-only requests", () => {
    const current = reply("", "processing");
    const messages = [reply("Orphan"), user(""), reply("Described the image."), user("Next"), current];

    expect(priorTurns(messages, current._id)).toEqual([
      { type: "text", role: "user", content: "(images only)" },
      { type: "text", role: "assistant", content: "Described the image." },
    ]);
  });
});
