/**
 * Conversation history in a real `processMessage` run (#293): earlier turns
 * reach the model as chat messages between the system prompt and the request,
 * and the system prompt does not change with them.
 */

import { getFunctionName } from "convex/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  query: vi.fn(),
  mutation: vi.fn(),
}));

vi.mock("@/lib/convex-client", async () => {
  const { withEnvPlatform, withEntitlement } = await import("@/features/ai-providers/server/active-platform.mock");
  return { convex: { query: withEnvPlatform(mocks.query), mutation: withEntitlement(mocks.mutation) } };
});

// Leave enough steps for the 24-read trimming/replay case in this file.
vi.mock("./constants", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  MAX_AGENT_STEPS: 26,
}));

import { TODO_PROMPT } from "./tools/update-todos";
import { DEFAULT_CONVERSATION_TITLE } from "../constants";
import { MAX_AGENT_STEPS, STEP_BUDGET_NOTE } from "./constants";
import { AGENT_FAILURE_MESSAGE, OLDER_REQUESTS_NOTE, OLDER_REQUESTS_REPLY, UNFINISHED_REPLY } from "./lib/conversation-history";
import { drive, text, toolCall } from "./process-message.driver";

type Stored = { _creationTime?: number; _id: string; role: "user" | "assistant"; content: string; status?: string; imageUrls?: string[] };

let recentMessages: Stored[] = [];
let conversationTitle = "Existing chat";
let contextStartsAt: number | undefined;
let olderRequests: () => unknown = () => [];
// An app with a file of its own: a new one would get a design kit's note with its request.
const OWN_FILES: { _id: string; name: string; type: "file" | "folder"; parentId?: string }[] = [{ _id: "readme", name: "README.md", type: "file" }];
let projectFiles = OWN_FILES;

const QUERIES: Record<string, () => unknown> = {
  "system:getConversationById": () => ({ title: conversationTitle, contextStartsAt }),
  "conversations:olderRequests": () => olderRequests(),
  "system:getRecentMessages": () => recentMessages,
  "system:getProjectById": () => ({ ownerId: "user_1" }),
  "system:getProjectMcpConnections": () => [],
  "system:getProjectFiles": () => projectFiles,
  "system:getProjectSkills": () => [],
  "system:getFileById": () => ({ _id: "f1", name: "a.ts", type: "file", content: "line\n".repeat(6000) }),
  "swarm:getSwarmSettings": () => ({ enabled: true, platformMaxDepth: 2 }),
};

interface ChatBody {
  messages: Array<{ role: string; content: unknown }>;
  tools?: unknown[];
  tool_choice?: string;
}

const firstCodingRequest = (bodies: unknown[]) =>
  (bodies as ChatBody[]).find((body) => body.tools?.length);

/** A conversation ending in the current request ("m1" is the run's reply). */
const conversation = (...earlier: Stored[]): Stored[] => [
  ...earlier,
  { _id: "u-now", role: "user", content: "Now make it dark" },
  { _id: "m1", role: "assistant", content: "", status: "processing" },
];

const run = async () =>
  firstCodingRequest(
    (await drive({ modelId: "x-ai/grok-4.7" }, [{ data: text("Done.") }], "Now make it dark"))
      .inferenceBodies,
  );

beforeEach(() => {
  vi.resetAllMocks();
  conversationTitle = "Existing chat";
  contextStartsAt = undefined;
  olderRequests = () => [];
  vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", "ik");
  vi.stubEnv("OPENROUTER_API_KEY", "sk-or-platform");
  vi.spyOn(console, "error").mockImplementation(() => {});
  mocks.query.mockImplementation(async (ref) => QUERIES[getFunctionName(ref)]?.());
  mocks.mutation.mockResolvedValue(null);
});

describe("processMessage conversation history", () => {
  it("attaches images only to the current request when earlier turns exist", async () => {
    recentMessages = conversation(
      { _id: "u1", role: "user", content: "Earlier request", imageUrls: ["https://example.com/old.png"] },
      { _id: "a1", role: "assistant", content: "Earlier reply" },
    );
    recentMessages[2].imageUrls = ["https://example.com/current.png"];
    const request = await run();
    expect(request?.messages.slice(1)).toEqual([
      { role: "user", content: "Earlier request" },
      { role: "assistant", content: "Earlier reply" },
      { role: "user", content: [
        { type: "text", text: "Now make it dark" },
        { type: "image_url", image_url: { url: "https://example.com/current.png" } },
      ] },
    ]);
  });

  it("sends earlier turns to the codenaya-summary last step", async () => {
    recentMessages = conversation(
      { _id: "u1", role: "user", content: "Earlier request" },
      { _id: "a1", role: "assistant", content: "Earlier reply" },
    );
    const outcome = await drive({ modelId: "x-ai/grok-4.7" }, [
      ...Array.from({ length: MAX_AGENT_STEPS - 1 }, (_, turn) => ({ data: toolCall("listFiles", { turn }) })),
      { data: text("Summary.") },
    ], "Now make it dark");
    expect(outcome.finalType).toBe("function-resolved");
    const last = (outcome.inferenceBodies as ChatBody[]).at(-1)!;
    expect(last.tool_choice).toBe("none");
    expect(last.messages.slice(1, 4)).toEqual([
      { role: "user", content: "Earlier request" },
      { role: "assistant", content: "Earlier reply" },
      { role: "user", content: "Now make it dark" },
    ]);
    expect(last.messages.at(-1)).toEqual({ role: "user", content: STEP_BUDGET_NOTE });
  }, 20_000);

  // P0: a pizzeria prompt built a generic app after its first run was stopped.
  const PIZZERIA = "A fully built, minimalist premium website for a pizzeria: Home, Menu, Reservations.";
  const SOLO: Record<string, unknown> = {};
  const SWARM: Record<string, unknown> = { mode: "swarm", ownerId: "user_1" };
  /** The first coding request's messages after the system prompt, as the model got them. */
  const firstCall = async (request: string, event: Record<string, unknown>) => {
    const outcome = await drive({ modelId: "x-ai/grok-4.7" }, [{ data: text("Done.") }], request, event);
    const body = firstCodingRequest(outcome.inferenceBodies)!;
    expect(body.messages[0].role).toBe("system");
    return body.messages.slice(1).map(({ role, content }) => ({ role, content }));
  };

  it.each([
    ["dashboard create-with-prompt, single", SOLO],
    ["dashboard create-with-prompt, swarm", SWARM],
  ])("%s: the first call is the original prompt", async (_route, event) => {
    // What create-with-prompt stores: a default-titled chat with the prompt and its reply placeholder.
    conversationTitle = DEFAULT_CONVERSATION_TITLE;
    recentMessages = conversation().slice(-1);
    recentMessages.unshift({ _id: "u1", role: "user", content: PIZZERIA });

    expect(await firstCall(PIZZERIA, event)).toEqual([{ role: "user", content: PIZZERIA }]);
  });

  it.each([
    ["in-project send, single", SOLO],
    ["in-project send, swarm", SWARM],
  ])("%s: the first call ends with the original prompt", async (_route, event) => {
    recentMessages = [
      { _id: "u0", role: "user", content: "Set up the project" },
      { _id: "a0", role: "assistant", content: "Set it up.", status: "completed" },
      { _id: "u1", role: "user", content: PIZZERIA },
      { _id: "m1", role: "assistant", content: "", status: "processing" },
    ];

    expect(await firstCall(PIZZERIA, event)).toEqual([
      { role: "user", content: "Set up the project" },
      { role: "assistant", content: "Set it up." },
      { role: "user", content: PIZZERIA },
    ]);
  });

  it.each([
    ["single", SOLO],
    ["swarm", SWARM],
  ])("keeps the prompt of a stopped run when the user says continue (%s)", async (_mode, event) => {
    conversationTitle = "Premium Minimalist Pizzeria Website Build";
    recentMessages = [
      { _id: "u1", role: "user", content: PIZZERIA },
      { _id: "a1", role: "assistant", content: "", status: "cancelled" },
      { _id: "u2", role: "user", content: "continue" },
      { _id: "m1", role: "assistant", content: "", status: "processing" },
    ];

    expect(await firstCall("continue", event)).toEqual([
      { role: "user", content: PIZZERIA },
      { role: "assistant", content: UNFINISHED_REPLY },
      { role: "user", content: "continue" },
    ]);
  });

  it("sends earlier turns as messages, in order, before the request", async () => {
    recentMessages = conversation(
      { _id: "u1", role: "user", content: "Build a todo app" },
      { _id: "a1", role: "assistant", content: "Built a todo app.", status: "completed" },
      { _id: "u2", role: "user", content: "Add a chart" },
      { _id: "a2", role: "assistant", content: AGENT_FAILURE_MESSAGE, status: "completed" },
    );

    const request = await run();

    expect(request?.messages.map(({ role, content }) => ({ role, content })).slice(1)).toEqual([
      { role: "user", content: "Build a todo app" },
      { role: "assistant", content: "Built a todo app." },
      { role: "user", content: "Add a chart" },
      { role: "assistant", content: UNFINISHED_REPLY },
      { role: "user", content: "Now make it dark" },
    ]);
    expect(request?.messages[0].role).toBe("system");
    expect(JSON.stringify(request?.messages[0])).not.toContain("Build a todo app");
  });

  describe("in a chat longer than the messages it reads whole", () => {
    /** Ten rows: four requests with their replies, then the current one. */
    const longChat = () => conversation(...Array.from({ length: 4 }, (_, i): Stored[] => [
      { _id: `u${i}`, role: "user", content: `Request ${i}` },
      { _id: `a${i}`, role: "assistant", content: `Reply ${i}`, status: "completed" },
    ]).flat()).map((row, i) => ({ ...row, _creationTime: 100 + i }));
    const older = [
      { _id: "o1", _creationTime: 1, content: "Build a pizzeria site" },
      { _id: "o2", _creationTime: 2, content: "Only green, never red" },
    ];
    const memory = [
      { role: "user", content: `${OLDER_REQUESTS_NOTE}\n\n- Build a pizzeria site\n- Only green, never red` },
      { role: "assistant", content: OLDER_REQUESTS_REPLY },
    ];
    const olderQueries = () =>
      mocks.query.mock.calls.filter(([ref]) => getFunctionName(ref) === "conversations:olderRequests").map(([, args]) => args);

    it("sends the older requests after the unchanged system prompt, before the earlier turns", async () => {
      recentMessages = conversation();
      const system = (await run())!.messages[0];
      expect(olderQueries()).toEqual([]);

      recentMessages = longChat();
      olderRequests = () => older;
      const request = await run();

      expect(request!.messages[0]).toEqual(system);
      expect(request!.messages.slice(1, 4)).toEqual([...memory, { role: "user", content: "Request 0" }]);
      expect(request!.messages).toHaveLength(1 + 2 + 8 + 1);
      expect(request!.messages.at(-1)).toEqual({ role: "user", content: "Now make it dark" });
      expect(olderQueries()).toEqual([{ internalKey: "ik", conversationId: "c1", before: 100 }]);
    });

    it("reads nothing from before a fresh start", async () => {
      recentMessages = longChat();
      olderRequests = () => older;
      contextStartsAt = 106;
      expect((await run())!.messages.slice(1)).toEqual([
        { role: "user", content: "Request 3" },
        { role: "assistant", content: "Reply 3" },
        { role: "user", content: "Now make it dark" },
      ]);
    });

    it("runs without them when they can't be read", async () => {
      recentMessages = longChat();
      olderRequests = () => { throw new Error("down"); };
      expect((await run())!.messages[1]).toEqual({ role: "user", content: "Request 0" });
    });

    it("goes on with the plain list that a run saved before there were older requests", async () => {
      recentMessages = longChat();
      const first = await drive({ modelId: "x-ai/grok-4.7" }, [{ data: text("Done.") }], "Now make it dark");
      const saved = Object.values(first.stepState).find((step) =>
        (step as { data?: { older?: unknown } }).data?.older) as { id: string };
      // Only the saved step holds the chat now.
      const rows = recentMessages;
      recentMessages = [];
      const outcome = await drive({ modelId: "x-ai/grok-4.7" }, [{ data: text("Done.") }], "Now make it dark", {}, {
        initialStepState: { [saved.id]: { id: saved.id, data: rows } },
      });

      expect(outcome.finalType).toBe("function-resolved");
      const messages = firstCodingRequest(outcome.inferenceBodies)!.messages;
      expect(messages).toHaveLength(1 + 8 + 1);
      expect(messages[1]).toEqual({ role: "user", content: "Request 0" });
    });
  });

  it("puts the project's paths in the system prompt (#292)", async () => {
    recentMessages = conversation();
    projectFiles = [
      { _id: "f2", name: "App.tsx", type: "file", parentId: "f1" },
      { _id: "f1", name: "src", type: "folder" },
    ];
    const request = await run();
    projectFiles = OWN_FILES;

    expect(String(request?.messages[0].content).replace(TODO_PROMPT, "")).toMatch(/## Project files\n.*\nsrc\/\nsrc\/App\.tsx$/);
  });

  it("keeps the system prompt byte-identical across runs with different history", async () => {
    recentMessages = conversation();
    const first = await run();

    recentMessages = conversation(
      { _id: "u1", role: "user", content: "Build a todo app" },
      { _id: "a1", role: "assistant", content: "Built a todo app.", status: "completed" },
    );
    const second = await run();

    expect(first?.messages).toHaveLength(2);
    expect(second?.messages).toHaveLength(4);
    expect(second?.messages[0]).toEqual(first?.messages[0]);
  });
});


it("bounds file payloads in a long stub run and deterministically replays the requests", async () => {
  recentMessages = conversation();
  const inferences = [
    ...Array.from({ length: 24 }, (_, i) => {
      const data = toolCall("readFiles", { fileIds: ["f1"], turn: i });
      data.choices[0].message.tool_calls[0].id = `read_${i}`;
      return { data };
    }),
    { data: text("Done.") },
  ];
  const run = () => drive({ modelId: "x-ai/grok-4.7" }, inferences);
  const first = await run();
  expect(first.finalType).toBe("function-resolved");
  const requests = (first.inferenceBodies as ChatBody[]).filter((body) => body.tools?.length);
  expect(requests).toHaveLength(25);
  const sizes = requests.map((body) => JSON.stringify(body).length);
  const system = requests[0].messages[0];
  expect(requests.every((body) => JSON.stringify(body.messages[0]) === JSON.stringify(system))).toBe(true);
  expect(sizes.at(-1)!).toBeLessThan(sizes[12] * 1.1);
  const final = JSON.stringify(requests.at(-1));
  expect(final).toContain("content omitted from history");
  const lastTool = requests.at(-1)!.messages.filter((m) => m.role === "tool").at(-1)!;
  expect(JSON.parse(JSON.parse(lastTool.content as string).data)[0].content.length).toBe(30_000);
  const untrimmedEstimate = sizes[0] + 24 * (sizes[1] - sizes[0]);
  process.stdout.write(`[history-trim] ${JSON.stringify({ finalChars: sizes.at(-1), untrimmedEstimate,
    estimatedTokensSaved: Math.floor((untrimmedEstimate - sizes.at(-1)!) / 4), requestChars: sizes })}\n`);
  const replay = await run();
  expect(replay.inferenceBodies).toEqual(first.inferenceBodies);
  // Two full 24-turn replays: ~10s on a dev machine, and CI runs about twice as slow.
}, 40_000);
