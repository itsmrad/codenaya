import { describe, expect, it } from "vitest";

import { contextText, documentContext } from "./attached-documents";
import { goalRoundMessage } from "./goal";
import { asQuote } from "./quote";
import { MAX_OLDER_REQUEST_CHARS, MAX_OLDER_REQUESTS, MAX_OLDER_REQUESTS_CHARS, chatMemory, firstRecentRequest, memoryCount, RECENT_MESSAGES, requestLabel } from "./agent-memory";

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

  it("keeps the user's words, not the files and quotes that stand before them", () => {
    const selection = { id: "s", fileName: "src/app/page.tsx", content: "const a = 1;", startLine: 3, endLine: 3 };
    const requests = [
      `/review ${contextText(documentContext("prices.csv", "a,b\n```\n".repeat(200)))}\n\n${contextText(selection)}\n\nUse these prices`,
      `${asQuote("We could use blue. ".repeat(30))}\nNo, make it green`,
      asQuote("Only a quote"),
    ].map((content) => ({ ...user(content), _creationTime: 0 }));

    expect(contents(chatMemory([user("Now")], requests).older)).toEqual([
      "/review (file prices.csv) (file src/app/page.tsx) Use these prices",
      "No, make it green",
      "> Only a quote",
    ]);
  });

  it("keeps the user's decisions through a long goal, whose rounds the agent wrote", () => {
    const round = (n: number) => goalRoundMessage({ round: n, maxRounds: 20, remaining: "x".repeat(2000), buildFailed: false });
    const requests = [user("Never use red"), ...Array.from({ length: 19 }, (_, i) => user(round(i + 2)))];
    const { older } = chatMemory([user("Now")], [user("a".repeat(400)), user("b".repeat(400)), ...requests].map((row) => ({ ...row, _creationTime: 0 })));

    expect(older).toHaveLength(22);
    expect(older[2].content).toBe("Never use red");
    expect(older[3].content).toBe("Keep working on the goal (round 2 of 20).");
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

describe("memoryCount", () => {
  const turns = (count: number, content = "Do it") => Array.from({ length: count }, () => [user(content), reply()]).flat();

  it("counts a short chat as known in full, without what was added to a run", () => {
    expect(memoryCount([])).toEqual({ whole: 0, short: 0, total: 0 });
    expect(memoryCount([...turns(2), user("Also blue", "a1")])).toEqual({ whole: 2, short: 0, total: 2 });
  });

  it("agrees with what the next run is given", () => {
    for (const chat of [turns(4), turns(5), turns(23), turns(80), turns(30, "x".repeat(400))]) {
      // As get-recent-messages does it, once the next request is there.
      const rows = [...chat, user("Next"), reply()];
      const recent = rows.slice(-RECENT_MESSAGES);
      const first = firstRecentRequest(recent)!;
      const requests = rows.filter((row) => row.role === "user" && row._creationTime < first._creationTime).slice(-MAX_OLDER_REQUESTS);
      const memory = chatMemory(recent, requests);
      expect(memoryCount(chat)).toEqual({
        whole: memory.recent.filter(({ role }) => role === "user").length - 1,
        short: memory.older.length,
        total: chat.length / 2,
      });
    }
  });

  it("knows nothing from before a clear, and again what came after it", () => {
    const chat = turns(6);
    const clearedAt = chat.at(-1)!._creationTime + 0.001;
    expect(memoryCount(chat, clearedAt)).toEqual({ whole: 0, short: 0, total: 6 });
    expect(memoryCount([...chat, ...turns(1)], clearedAt)).toEqual({ whole: 1, short: 0, total: 7 });
  });
});

describe("requestLabel", () => {
  const file = contextText(documentContext("prices.csv", "a,b\n```\n1,2"));

  it("is the user's words, without the files, code and quotes before them", () => {
    const code = contextText({ id: "s", fileName: "src/app.tsx", content: "const a = 1;", startLine: 3, endLine: 3 });
    expect(requestLabel(`${file}\n\n${code}\n\nUse these prices\nand sort them`)).toBe("Use these prices\nand sort them");
    expect(requestLabel(`/review ${file}\n\nUse these prices`)).toBe("/review Use these prices");
    expect(requestLabel(`${asQuote("We could use blue.")}\nNo, make it green`)).toBe("No, make it green");
  });

  it("names the files when there are no words, and leaves other messages as they are", () => {
    expect(requestLabel(`${file}\n\n`).trim()).toBe("(file prices.csv)");
    expect(requestLabel("Make it blue\n\nand larger")).toBe("Make it blue\n\nand larger");
    expect(requestLabel("/review")).toBe("/review");
    expect(requestLabel("")).toBe("");
  });
});
