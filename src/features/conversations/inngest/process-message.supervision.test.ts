/**
 * A supervised project (`lib/supervise.ts`) in a real `processMessage` run: the
 * owner is asked first, only a yes lets a change happen, and nothing the run
 * does after a no gets around it.
 */

import { createHash } from "node:crypto";
import { getFunctionName } from "convex/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ query: vi.fn(), mutation: vi.fn(), repairBuild: vi.fn() }));

vi.mock("@/lib/convex-client", async () => {
  const { withEnvPlatform, withEntitlement } = await import("@/features/ai-providers/server/active-platform.mock");
  return { convex: { query: withEnvPlatform(mocks.query), mutation: withEntitlement(mocks.mutation) } };
});
vi.mock("./build-repair", async (importOriginal) => ({ ...(await importOriginal<object>()), repairBuild: mocks.repairBuild }));

import { inngest } from "@/inngest/client";
import { BUILD_CHECK_NUDGE } from "./build-check-gate";
import { SWARM_DELEGATE_NUDGE } from "./constants";
import { drive, text, toolCall } from "./process-message.driver";

type Row = { status: "pending" | "answered" | "expired"; expiresAt: number; answer?: { optionId: string } };
type Asked = { question: string; detail?: string; options: { id: string; label: string }[] };

let askBefore: "deletes" | "changes" | undefined;
/** The owner's answers, in order; undefined lets the question lapse. */
let answers: Array<"yes" | "no" | undefined>;
let rows: Map<string, Row>;
let asked: Asked[];
let failing: Set<string>;
/** Runs when the owner is asked: what changes while the question is open. */
let onAsk: () => void;
let files: { _id: string; name: string; type: string; parentId?: string }[];

const FILES = [
  { _id: "src", name: "src", type: "folder" },
  { _id: "old", name: "old", type: "folder", parentId: "src" },
  { _id: "a", name: "a.ts", type: "file", parentId: "old" },
  { _id: "b", name: "b.ts", type: "file", parentId: "old" },
  { _id: "app", name: "App.tsx", type: "file", parentId: "src" },
];

const QUERIES: Record<string, (args: Record<string, unknown>) => unknown> = {
  "system:getConversationById": () => ({ title: "Existing chat" }),
  "system:getRecentMessages": () => [],
  "system:getProjectById": () => ({ ownerId: "user_1", ...(askBefore ? { askBefore } : {}) }),
  "system:getProjectMcpConnections": () => [],
  "system:getProjectFiles": () => files,
  "files:getBuildFiles": () => [],
  "system:getEnvVarsForSandbox": () => [],
  "system:getProjectSkills": () => [],
  "agentTasks:listStopped": () => [],
  "swarm:getSwarmSettings": () => ({ enabled: true, platformMaxDepth: 2 }),
  "runQuestions:get": ({ invocationId }) => {
    const row = rows.get(String(invocationId));
    return row ? { status: row.status, expiresAt: row.expiresAt } : null;
  },
};

const MUTATIONS: Record<string, (args: Record<string, unknown>) => unknown> = {
  "agentTasks:createTasks": ({ tasks }) => (tasks as unknown[]).map((_, i) => `task_${i}`),
  "helperReports:read": () => ({ reports: [], open: [] }),
  "system:createFolder": ({ name }) => `folder_${name}`,
  "system:createFiles": ({ files }) => (files as { name: string }[]).map(({ name }) => ({ name, fileId: `f_${name}` })),
  "runQuestions:create": (args) => {
    const id = String(args.invocationId);
    if (rows.has(id)) return null;
    const answer = answers[asked.length];
    asked.push(args as unknown as Asked);
    onAsk();
    rows.set(id, {
      expiresAt: Number(args.expiresAt),
      ...(answer ? { status: "answered", answer: { optionId: answer } } : { status: "pending" }),
    });
    return null;
  },
  "runQuestions:expire": ({ invocationId }) => {
    const row = rows.get(String(invocationId));
    return row ? (row.answer ? { answer: row.answer } : {}) : null;
  },
};

const called = (name: string) =>
  mocks.mutation.mock.calls.filter(([ref]) => getFunctionName(ref) === name).map(([, args]) => args as Record<string, unknown>);

/** Every mutation that changes the project. */
const changes = () => ["createFiles", "createFolder", "updateFile", "renameFile", "deleteFile"].flatMap((name) => called(`system:${name}`));

interface ChatBody {
  messages: Array<{ role: string; content: unknown }>;
  tools?: Array<{ function: { name: string } }>;
}
const bodies = (outcome: { inferenceBodies: unknown[] }) => outcome.inferenceBodies as ChatBody[];
const systemPrompt = (outcome: { inferenceBodies: unknown[] }) => String(bodies(outcome)[0].messages[0].content);
const toolResults = (outcome: { inferenceBodies: unknown[] }) =>
  bodies(outcome).at(-1)!.messages.filter(({ role }) => role === "tool").map(({ content }) => (JSON.parse(String(content)) as { data: string }).data);
const reply = () => called("system:updateMessageContent").at(-1);

const write = (path = "src/new.ts") => toolCall("writeFiles", { files: [{ path, content: "export const secretValue = 1;\n" }] });
const deleteOld = toolCall("deleteFiles", { paths: ["src/old"] });
const DONE = text("Done.");

const run = (replies: unknown[], extra: Record<string, unknown> = {}, options: Parameters<typeof drive>[4] = {}) =>
  drive({ modelId: "x-ai/grok-4.7" }, replies.map((data) => ({ data })), "Tidy up", { ownerId: "user_1", ...extra }, {
    // The wait's own pauses grow to minutes; a jump past the deadline ends one that nobody answers.
    onSleep: () => vi.setSystemTime(Date.now() + 16 * 60_000),
    ...options,
  });

const stepId = (name: string) => createHash("sha1").update(name).digest("hex");
const admission = (outcome: { stepState: Record<string, unknown> }) =>
  (outcome.stepState[stepId("get-run-credit-limit")] as { data: Record<string, unknown> }).data;

beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", "ik");
  vi.stubEnv("OPENROUTER_API_KEY", "sk-or-platform");
  vi.stubEnv("E2B_API_KEY", "");
  vi.stubEnv("CREDIT_LIMITS_ENFORCED", "");
  for (const method of ["error", "warn"] as const) vi.spyOn(console, method).mockImplementation(() => {});
  askBefore = undefined;
  answers = [];
  rows = new Map();
  asked = [];
  failing = new Set();
  onAsk = () => {};
  files = FILES;
  const answer = (table: typeof QUERIES) => async (ref: never, args: never) => {
    const name = getFunctionName(ref);
    if (failing.has(name)) throw new Error("backend is down");
    return table[name]?.(args) ?? null;
  };
  mocks.query.mockImplementation(answer(QUERIES));
  mocks.mutation.mockImplementation(answer(MUTATIONS));
  mocks.repairBuild.mockResolvedValue(null);
});
afterEach(() => vi.useRealTimers());

describe("an unsupervised run", () => {
  it("asks nothing and is told nothing, and its saved result says nothing new", async () => {
    const outcome = await run([write(), deleteOld, DONE]);

    expect(asked).toEqual([]);
    expect(called("system:deleteFile")).toHaveLength(1);
    expect(admission(outcome)).toEqual({ version: 1, admission: null, refusal: null, hasMcpConnections: false });
    expect(systemPrompt(outcome)).not.toContain("Supervision");
    expect(mocks.repairBuild).toHaveBeenCalledWith(expect.objectContaining({ supervised: false }));
  });

  it("makes the steps of a supervised run that has nothing to ask, and those only", async () => {
    const replies = [toolCall("listFiles"), write(), DONE];
    const plain = await run(replies);
    askBefore = "deletes";
    const supervised = await run(replies);

    expect(Object.keys(supervised.stepState)).toEqual(Object.keys(plain.stepState));
    expect(systemPrompt(supervised).startsWith(systemPrompt(plain))).toBe(true);
  });

  it("stays one when it started before there was a choice", async () => {
    askBefore = "changes";
    const id = stepId("get-run-credit-limit");
    const outcome = await run([write(), deleteOld, DONE], {}, {
      initialStepState: { [id]: { id, data: { version: 1, admission: null, refusal: null, hasMcpConnections: false } } },
    });

    expect(outcome.finalType).toBe("function-resolved");
    expect(asked).toEqual([]);
    expect(called("system:deleteFile")).toHaveLength(1);
  });

  it("is what a plan-mode run is, whatever the project says", async () => {
    askBefore = "changes";
    const outcome = await run([DONE], { mode: "plan" });
    expect(systemPrompt(outcome)).not.toContain("## Supervision");
  });
});

describe("a supervised run", () => {
  it("does not start when the choice can't be read", async () => {
    askBefore = "changes";
    const answer = mocks.query.getMockImplementation()!;
    // Only the read of the choice fails: the one after the connections, in the run's first step.
    let last = "";
    let failed = false;
    mocks.query.mockImplementation(async (ref, args) => {
      const name = getFunctionName(ref);
      const choice = !failed && last === "system:getProjectMcpConnections" && name === "system:getProjectById";
      last = name;
      if (!choice) return answer(ref, args);
      failed = true;
      throw new Error("backend is down");
    });
    const outcome = await run([write(), DONE]);

    expect(failed).toBe(true);
    expect(outcome.finalType).not.toBe("function-resolved");
    expect(outcome.inferenceBodies).toEqual([]);
    expect(changes()).toEqual([]);
  });

  it("knows for every tool whether it changes the project", async () => {
    askBefore = "changes";
    const offered = bodies(await run([DONE], { mode: "swarm" }))[0].tools!.map((tool) => tool.function.name);
    // A new tool belongs in this list only when it changes nothing. Otherwise it belongs in CHANGE_TOOLS.
    const harmless = ["listFiles", "readFiles", "searchFiles", "checkBuild", "scrapeUrls", "loadSkill", "requestEnvVar", "messageHelper", "stopHelper"];
    for (const name of offered.filter((tool) => !harmless.includes(tool))) {
      asked = [];
      rows.clear();
      const input = name === "deleteFiles" ? { paths: ["src/App.tsx"] }
        : name === "delegateTasks" ? { tasks: [{ id: "a", title: "Pages" }] } : {};
      answers = ["no"];
      const outcome = await run([toolCall(name, input), DONE]);
      // Only a swarm run has delegateTasks; the swarm test below asks for it.
      if (name !== "delegateTasks") expect([name, asked.length, toolResults(outcome)]).toEqual([name, 1, [expect.stringContaining("said no")]]);
    }
  }, 60_000);

  it("asks once before its first change, and again before each delete", async () => {
    askBefore = "changes";
    answers = ["yes", "yes", "no"];
    const outcome = await run([
      write(), write("src/two.ts"), deleteOld, toolCall("deleteFiles", { paths: ["src/App.tsx"] }), DONE,
    ]);

    expect(asked.map(({ question }) => question)).toEqual([
      expect.stringContaining("Let the agent change this project?"),
      "Delete these 3 files and folders?",
      "Delete src/App.tsx?",
    ]);
    expect(asked[0].detail).toBe("First, these files:\nsrc/new.ts");
    // A folder's files are named too, and nothing of what is in a file.
    expect(asked[1].detail).toBe("src/old/\nsrc/old/a.ts\nsrc/old/b.ts");
    expect(JSON.stringify(asked)).not.toContain("secretValue");
    expect(called("system:createFiles")).toHaveLength(2);
    expect(called("system:deleteFile").map(({ fileId }) => fileId)).toEqual(["old"]);
    expect(toolResults(outcome).at(-1)).toContain("said no");
  });

  it("asks about nothing but deletes when that is the choice", async () => {
    askBefore = "deletes";
    answers = ["yes"];
    await run([write(), toolCall("renameFile", { path: "src/App.tsx", newName: "Main.tsx" }), deleteOld, DONE]);

    expect(asked.map(({ question }) => question)).toEqual(["Delete these 3 files and folders?"]);
    expect(called("system:deleteFile")).toHaveLength(1);
  });

  it("deletes nothing that was added while the owner was asked, and asks again", async () => {
    askBefore = "deletes";
    answers = ["yes", "yes"];
    onAsk = () => { files = [...FILES, { _id: "mine", name: "mine.ts", type: "file", parentId: "old" }]; };
    const outcome = await run([deleteOld, deleteOld, DONE]);

    expect(toolResults(outcome)[0]).toContain('"src/old/mine.ts" was not on the list');
    expect(asked.map(({ detail }) => detail)).toEqual([
      "src/old/\nsrc/old/a.ts\nsrc/old/b.ts",
      "src/old/\nsrc/old/a.ts\nsrc/old/b.ts\nsrc/old/mine.ts",
    ]);
    // Only the second call, after the second yes.
    expect(called("system:deleteFile").map(({ fileId }) => fileId)).toEqual(["old"]);
    expect(toolResults(outcome)[1]).toContain("successfully");
  });

  it("does not ask about a delete that can't work", async () => {
    askBefore = "deletes";
    const outcome = await run([toolCall("deleteFiles", { paths: ["src/App.tsx", "nope.ts"] }), DONE]);
    expect(asked).toEqual([]);
    expect(toolResults(outcome)).toEqual([expect.stringContaining('"nope.ts" not found')]);
  });

  it("changes nothing after a no to its first write: no other tool, no push to go on, no repair", async () => {
    askBefore = "changes";
    answers = ["no", "yes", "yes", "yes"];
    const outcome = await run([
      write(), toolCall("createFolder", { name: "x", parentId: "" }), deleteOld, text("You said no, so I changed nothing."),
    ]);

    expect(asked).toHaveLength(1);
    expect(changes()).toEqual([]);
    expect(toolResults(outcome)).toHaveLength(3);
    expect(outcome.inferenceBodies).toHaveLength(4);
    expect(mocks.repairBuild).not.toHaveBeenCalled();
    expect(reply()).toMatchObject({ content: "You said no, so I changed nothing." });
    expect(reply()).not.toHaveProperty("outcome");
  });

  it("does not push a run on to checks or repairs when a no came after other changes", async () => {
    askBefore = "deletes";
    answers = ["no"];
    const outcome = await run([write(), deleteOld, write("src/old/a.ts"), DONE]);

    expect(called("system:createFiles")).toHaveLength(1);
    expect(called("system:updateFile")).toEqual([]);
    expect(called("system:deleteFile")).toEqual([]);
    expect(outcome.inferenceBodies).toHaveLength(4);
    expect(JSON.stringify(outcome.inferenceBodies)).not.toContain(BUILD_CHECK_NUDGE);
    expect(mocks.repairBuild).not.toHaveBeenCalled();
  });

  it("repairs a build it was allowed to change, without deletes", async () => {
    askBefore = "changes";
    answers = ["yes"];
    await run([write(), DONE]);
    expect(mocks.repairBuild).toHaveBeenCalledWith(expect.objectContaining({ supervised: true }));
  });

  it("says that nobody answered, not that the user refused", async () => {
    askBefore = "changes";
    const outcome = await run([write(), write("src/two.ts"), DONE]);

    expect(asked).toHaveLength(1);
    expect(changes()).toEqual([]);
    for (const result of toolResults(outcome)) {
      expect(result).toContain("nobody answered in time");
      expect(result).not.toContain("said no");
    }
  });

  it("changes nothing when it can't ask", async () => {
    askBefore = "deletes";
    failing.add("runQuestions:create");
    const outcome = await run([deleteOld, DONE]);

    expect(changes()).toEqual([]);
    expect(toolResults(outcome)).toEqual([expect.stringContaining("could not be asked")]);
  });

  it("keeps the choice it started with when the owner switches in the middle", async () => {
    askBefore = "changes";
    answers = ["no"];
    const answer = mocks.query.getMockImplementation()!;
    mocks.query.mockImplementation(async (ref, args) => {
      // Read after the run's first step.
      if (getFunctionName(ref) === "system:getRecentMessages") askBefore = undefined;
      return answer(ref, args);
    });
    await run([write(), DONE]);
    expect(asked).toHaveLength(1);
    expect(changes()).toEqual([]);
  });
});

describe("a supervised swarm run", () => {
  const PLAN = {
    tasks: [
      { id: "pages", title: "Pages", brief: "Build the home page.", ownedPaths: ["src/pages/"] },
      { id: "nav", title: "Navigation", brief: "Build the nav bar.", ownedPaths: ["src/components/nav.tsx"] },
    ],
  };
  const started = () => vi.mocked(inngest.send).mock.calls.flatMap(([events]) => events as unknown as Array<{ name: string; data: { supervised?: boolean } }>)
    .filter(({ name }) => name === "agent-task/run").map(({ data }) => data.supervised);
  beforeEach(() => { vi.spyOn(inngest, "send").mockResolvedValue({ ids: [] }); });
  const swarm = (replies: unknown[]) =>
    drive({ modelId: "x-ai/grok-4.7" }, replies.map((data) => ({ data })), "Build a pizzeria site with home, menu, about and contact pages",
      { mode: "swarm", ownerId: "user_1" }, { onSleep: () => {} });

  it("is not made to hand out work after a no", async () => {
    askBefore = "changes";
    answers = ["no"];
    const outcome = await swarm([toolCall("delegateTasks", PLAN), DONE]);

    expect(asked[0].detail).toBe("First, work for its helpers:\nPages\nNavigation");
    expect(started()).toEqual([]);
    expect(changes()).toEqual([]);
    expect(outcome.inferenceBodies).toHaveLength(2);
    expect(JSON.stringify(outcome.inferenceBodies)).not.toContain(SWARM_DELEGATE_NUDGE);
  });

  it.each([["changes", true], ["deletes", true], [undefined, undefined]] as const)("tells its workers (%s)", async (choice, supervised) => {
    askBefore = choice;
    answers = ["yes"];
    await swarm([toolCall("delegateTasks", PLAN), toolCall("checkBuild"), DONE]);

    expect(started()).toEqual([supervised, supervised]);
    expect(asked).toHaveLength(choice === "changes" ? 1 : 0);
  });
});
