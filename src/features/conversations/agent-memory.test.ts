import { describe, expect, it } from "vitest";

import { MAX_OLDER_REQUEST_CHARS, MAX_OLDER_REQUESTS_CHARS, chatMemory } from "./agent-memory";

let time = 0;
const user = (content: string, steeredInto?: string) =>
  ({ _creationTime: ++time, role: "user" as const, content, ...(steeredInto ? { steeredInto } : {}) });
const reply = () => ({ _creationTime: ++time, role: "assistant" as const, content: "Done." });

const contents = (rows: { content: string }[]) => rows.map(({ content }) => content);

describe("chatMemory", () => {
  it("keeps the requests from before the first one still read whole, with what was added to them", () => {
    // The window starts at the reply to "Add filters", which read "Use blue" on the way.
    const requests = [user("Build a todo app"), user("Add filters")];
    const orphan = [reply(), user("Use blue", "a1")];
    const recent = [...orphan, user("Now make it dark"), reply()];

    expect(chatMemory(recent, [...requests, orphan[1] as ReturnType<typeof user>, recent[2] as ReturnType<typeof user>])).toEqual({
      recent,
      older: [{ content: "Build a todo app" }, { content: "Add filters" }, { content: "Use blue", added: true }],
    });
  });

  it("cuts each request to one short line and leaves out those with images alone", () => {
    const long = `Use   these\n\ncolours: ${"x".repeat(400)}`;
    const emoji = "y".repeat(MAX_OLDER_REQUEST_CHARS - 2) + "🍕".repeat(4);
    const { older } = chatMemory([user("Now")], [user(long), user(" "), user(emoji)].map((row) => ({ ...row, _creationTime: 0 })));

    expect(older).toHaveLength(2);
    expect(older[0].content).toMatch(/^Use these colours: x+…$/);
    expect(older.every(({ content }) => content.length <= MAX_OLDER_REQUEST_CHARS && content.isWellFormed())).toBe(true);
  });

  it("keeps the newest when they are too long together", () => {
    const requests = Array.from({ length: 50 }, (_, i) => user(`${i} ${"x".repeat(400)}`));
    const { older } = chatMemory([user("Now")], requests);

    expect(older).toHaveLength(MAX_OLDER_REQUESTS_CHARS / MAX_OLDER_REQUEST_CHARS);
    expect(older.at(-1)!.content).toMatch(/^49 /);
    expect(older[0].content).toMatch(/^30 /);
  });

  it("uses nothing from before a fresh start", () => {
    const old = [user("Build a todo app"), user("Make it blue")];
    const recent = [user("Add filters"), reply(), user("Now a blog"), reply()];

    // Inside the recent messages: no older request is left.
    expect(chatMemory(recent, old, recent[2]._creationTime)).toEqual({ recent: recent.slice(2), older: [] });
    // Before them: only those after it.
    const { recent: whole, older } = chatMemory(recent, old, old[1]._creationTime);
    expect(whole).toEqual(recent);
    expect(contents(older)).toEqual(["Make it blue"]);
  });
});
