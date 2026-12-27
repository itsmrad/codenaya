// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Id } from "../../../../convex/_generated/dataModel";
import { TooltipProvider } from "@/components/ui/tooltip";
import { contextText, documentContext } from "../attached-documents";
import {
  EMPTY_DRAFT,
  addChatContext,
  chatDraftKey,
  readChatDraft,
  updateChatDraft,
} from "../store/chat-drafts";
import { clearAllChatDrafts } from "../store/clear-chat-drafts";
import { createFakeIndexedDb } from "../store/fake-indexed-db";
import { STOP_GRACE_MS } from "../run-cancel";
import { setModel } from "../hooks/use-agent-model";
import { useChatStore } from "../store/use-chat-store";
import { useEditorStore } from "@/features/editor/store/use-editor-store";
import type { ChatGoal } from "../hooks/use-chat-goal";
import { useCommandPalette } from "@/lib/command-palette";
import { ConversationSidebar } from "./conversation-sidebar";

/** The real chat panel and composer over fixture data: 200 messages, no backend. */
const chat = vi.hoisted(() => {
  const message = (index: number) => ({
    _id: `m${index}`,
    _creationTime: index,
    conversationId: "c1",
    projectId: "p1",
    role: index % 2 ? "assistant" : "user",
    content: `message ${index}`,
    status: "completed",
  });
  return {
    messages: Array.from({ length: 200 }, (_, index) => message(index)) as Record<string, unknown>[],
    conversations: [{ _id: "c1", title: "Chat" }] as { _id: string; title: string; lead?: object; startedBy?: string }[] | undefined,
    files: undefined as { _id: string; name: string; type: "file" }[] | undefined,
    /** A bot's chat, open because the bots page picked it. */
    botChat: null as null | { _id: string; title: string; botId: string },
    renders: 0,
    task: "",
    /** The finished replies that were the latest one at some point. */
    latest: new Set<string>(),
    /** What the last reply was given. */
    reply: null as { onRetry: () => Promise<boolean>; onRerun?: () => void; onDiagnose: () => void; onSuggestion: (line: string) => void } | null,
    /** Opens the note dialog, of the last user message. Set while the project has notes. */
    remember: undefined as (() => void) | undefined,
    notes: null as null | [],
    create: vi.fn(async () => "c1"),
    messagesReady: true,
    messagesFailed: false,
    activeRun: vi.fn<(projectId: string | null) => null>(() => null),
    queue: [] as { _id: string; content: string; imageCount: number; elementCount: number; paused?: string; steer?: boolean; goal?: boolean }[],
    projectRunning: false, byBot: false,
    goal: null as ChatGoal | null,
    stopGoal: vi.fn(async () => null),
    project: undefined as { name: string; importStatus?: string; _creationTime: number } | undefined,
    swarmEnabled: false,
    actions: { update: vi.fn(async () => null), move: vi.fn(async () => null), remove: vi.fn(async () => null), combine: vi.fn(async () => null) },
  };
});

const toast = vi.hoisted(() =>
  Object.assign(vi.fn(), { error: vi.fn(), warning: vi.fn(), info: vi.fn(), success: vi.fn(), dismiss: vi.fn() }),
);
vi.mock("sonner", () => ({ toast }));
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams() }));

vi.mock("./chat-message", () => {
  const Message = ({ onRemember }: { onRemember?: () => void }) => {
    chat.renders += 1;
    chat.remember = onRemember;
    return null;
  };
  const AssistantMessage = ({ added, isLast, message, ...reply }: {
    added?: { id: string; node: unknown }[]; isLast: boolean; message: { _id: string; status: string };
  } & NonNullable<typeof chat.reply>) => {
    chat.renders += 1;
    if (isLast) chat.reply = reply;
    if (isLast && message.status === "completed") chat.latest.add(message._id);
    return added ? createElement("div", { "data-added": added.map(({ id }) => id).join() }) : null;
  };
  return { UserMessage: Message, AssistantMessage };
});
vi.mock("../hooks/use-conversations", () => ({
  // As the query answers: undefined while it loads, null for a chat that is gone.
  useConversation: (id: string | null) =>
    chat.botChat && id === chat.botChat._id ? chat.botChat
      : id && chat.conversations ? (chat.conversations.find(({ _id }) => _id === id) ?? null) : undefined,
  useConversations: () => chat.conversations,
  useCreateConversation: () => chat.create,
  useMessages: (id: string | null) => {
    if (id && chat.messagesFailed) throw new Error("messages query failed");
    return id && chat.messagesReady ? chat.messages : undefined;
  },
  useActiveRun: chat.activeRun,
  useLiveReply: (message: unknown) => message,
  useRunState: () => ({ isRunning: chat.projectRunning, byBot: chat.byBot, firstBuild: false }),
}));
vi.mock("@/features/projects/hooks/use-projects", async (original) => ({
  ...(await original<typeof import("@/features/projects/hooks/use-projects")>()),
  useProject: () => chat.project,
}));
vi.mock("@/features/projects/hooks/use-project-notes", async (original) => ({
  ...(await original<typeof import("@/features/projects/hooks/use-project-notes")>()),
  useProjectNotes: () => chat.notes,
}));
vi.mock("@/features/projects/hooks/use-files", async (original) => ({
  ...(await original<typeof import("@/features/projects/hooks/use-files")>()),
  useFiles: () => chat.files,
}));
vi.mock("../hooks/use-message-queue", async (original) => ({
  ...(await original<typeof import("../hooks/use-message-queue")>()),
  useQueuedMessages: () => chat.queue,
  useQueueActions: () => chat.actions,
}));
vi.mock("../hooks/use-chat-goal", () => ({ useChatGoal: () => chat.goal, useStopGoal: () => chat.stopGoal }));
vi.mock("convex/react", async (original) => ({
  ...(await original<typeof import("convex/react")>()),
  useQuery: () => undefined,
  useQueries: () => ({}),
  useMutation: () => vi.fn(),
}));
vi.mock("../hooks/use-agent-tasks", async (original) => ({
  ...(await original<typeof import("../hooks/use-agent-tasks")>()),
  useSwarmEnabled: () => chat.swarmEnabled,
}));
vi.mock("@/features/integrations/components/project-integrations-context", () => ({
  useProjectIntegrations: () => ({ openIntegrations: vi.fn() }),
}));
vi.mock("../hooks/use-checkpoints", () => ({
  useRestoreInfo: () => undefined,
  useCheckpoints: () => [],
  useRestoreCheckpoint: () => vi.fn(),
  undoAction: vi.fn(),
}));
vi.mock("./agent-model-select", () => ({ AgentModelSelect: () => null }));
vi.mock("./supervision-picker", () => ({ SupervisionPicker: () => null }));
vi.mock("./effort-picker", () => ({ EffortPicker: () => null }));
vi.mock("./past-conversations-dialog", () => ({
  PastConversationsDialog: ({
    open,
    onSelect,
  }: {
    open: boolean;
    onSelect: (id: string) => void;
  }) =>
    open
      ? createElement(
          "div",
          null,
          ...(chat.conversations ?? []).map((conversation) =>
            createElement("button", { key: conversation._id, onClick: () => onSelect(conversation._id) }, conversation.title),
          ),
        )
      : null,
}));
vi.mock("@/features/projects/components/github-issues-dialog", () => ({
  GithubIssuesDialog: ({ open, onPick }: { open: boolean; onPick: (request: string) => void }) =>
    open ? createElement("button", { "aria-label": "Pick", onClick: () => onPick(chat.task) }) : null,
}));
vi.mock("./checkpoint-dialogs", () => ({ CheckpointHistoryDialog: () => null, RestoreCheckpointDialog: () => null }));
vi.mock("@/features/skills/hooks/use-skills", () => ({
  useProjectSkills: () => [{ name: "review", enabled: true }],
}));

const history = chat.messages;
const DRAFT = chatDraftKey("p1", "c1");
const NEW_DRAFT = chatDraftKey("p1", null);
const post = vi.fn<(request: Request) => Promise<Response>>();
const sentBody = async (call = 0) => post.mock.calls[call][0].clone().json();
const json = (body: object, init?: ResponseInit) => new Response(JSON.stringify(body), init);

let root: Root;
let host: HTMLElement;
const textarea = () => host.querySelector("textarea")!;
const button = (name: string) => host.querySelector<HTMLButtonElement>(`button[aria-label="${name}"]`);
const render = () =>
  act(async () =>
    root.render(
      createElement(
        TooltipProvider,
        null,
        createElement(ConversationSidebar, { projectId: "p1" as Id<"projects"> }),
      ),
    ),
  );
const type = (text: string) =>
  act(async () => {
    // React tracks the value through the element's own setter, so go around it as a browser does.
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(textarea(), text);
    textarea().dispatchEvent(new Event("input", { bubbles: true }));
  });

beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", post);
  post.mockReset().mockImplementation(async () => json({ success: true }));
  chat.messages = history;
  chat.conversations = [{ _id: "c1", title: "Chat" }];
  chat.botChat = null;
  chat.messagesReady = true;
  chat.messagesFailed = false;
  chat.queue = [];
  chat.projectRunning = chat.byBot = false;
  chat.goal = null;
  chat.stopGoal.mockClear();
  chat.project = undefined;
  chat.files = undefined;
  chat.swarmEnabled = false;
  chat.notes = null;
  for (const action of Object.values(chat.actions)) action.mockReset().mockResolvedValue(null);
  toast.mockClear();
  toast.error.mockClear();
  toast.warning.mockClear();
  toast.info.mockClear();
  useChatStore.setState({ queuedMessage: null, sendPending: false, selectedConversations: {}, chosenModes: {} });
  for (const key of [DRAFT, NEW_DRAFT, chatDraftKey("p1", "c2")]) updateChatDraft(key, { ...EMPTY_DRAFT, unconfirmed: undefined });
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  await render();
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

/** A run in progress, as the last message. */
const startRun = async (startedAt = Date.now()) => {
  chat.messages = [...history, { ...history[1], _id: "run", _creationTime: startedAt, content: "", status: "processing" }];
  chat.projectRunning = true;
  await render();
};
const waits = (_id: string, content: string, paused?: string) => ({ _id, content, imageCount: 0, elementCount: 0, paused });
const byText = (text: string) => [...host.querySelectorAll("button")].filter((element) => element.textContent === text);
const pressEnter = () =>
  act(async () => {
    textarea().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
  });
const settle = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 0))));
const openConversation = async (title: string) => {
  await act(async () => button("Past conversations")!.click());
  await act(async () => [...host.querySelectorAll("button")].find((element) => element.textContent === title)!.click());
};
const attachImage = async (name = "shot.png") => {
  const file = new File([new Uint8Array([137, 80, 78, 71])], name, { type: "image/png" });
  const input = host.querySelector<HTMLInputElement>('input[aria-label="Message attachments"]')!;
  await act(async () => {
    Object.defineProperty(input, "files", { value: [file], configurable: true });
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
};

describe("a bot's chat", () => {
  beforeEach(async () => {
    chat.botChat = { _id: "b1", title: "Tidy", botId: "bot" };
    await act(async () => useChatStore.getState().selectConversation("p1", "b1" as Id<"conversations">));
  });

  it("can be read but not replied to, and leads back to the user's own", async () => {
    expect(host.querySelector("textarea")).toBeNull();
    expect(host.textContent).toContain("You can read it, but not reply.");
    expect(chat.reply?.onRetry).toBeUndefined();
    expect(chat.reply?.onSuggestion).toBeUndefined();
    await act(async () => byText("Back to your chat")[0].click());
    expect(useChatStore.getState().selectedConversations.p1).toBe("c1");
    expect(textarea()).toBeTruthy();
  });

  it("still has Stop while the bot works", async () => {
    await startRun();
    expect(button("Stop")).toBeTruthy();
  });

  it("sends a message from outside the panel to the user's own chat", async () => {
    await act(async () => useChatStore.getState().queueMessage({ projectId: "p1", text: "fix it" }));
    await settle();
    expect(await sentBody()).toMatchObject({ conversationId: "c1", message: "fix it" });
    expect(useChatStore.getState().selectedConversations.p1).toBe("c1");
  });
});

describe("the chosen mode", () => {
  const radio = (name: string) => host.querySelector<HTMLButtonElement>(`[role=radio][aria-label="${name}"]`);
  const picked = () => host.querySelector('[role=radio][aria-checked="true"]')?.getAttribute("aria-label");
  /** Crossing the compact width closes this panel and opens the other layout's. */
  const reopen = async (projectId = "p1") => {
    await act(async () => root.render(null));
    await act(async () =>
      root.render(
        createElement(
          TooltipProvider,
          null,
          createElement(ConversationSidebar, { projectId: projectId as Id<"projects">, actionsInSheet: true }),
        ),
      ),
    );
  };

  it("stays when the window crosses the compact width, and is what gets sent", async () => {
    expect(picked()).toBe("Build");
    await act(async () => radio("Ask / Plan")!.click());
    await reopen();
    expect(picked()).toBe("Ask / Plan");
    await type("why is it slow?");
    await pressEnter();
    await settle();
    expect(await sentBody()).toMatchObject({ message: "why is it slow?", mode: "plan" });
  });

  it("belongs to one project", async () => {
    await act(async () => radio("Ask / Plan")!.click());
    await reopen("p2");
    expect(picked()).toBe("Build");
  });

  it("falls back to Build when Swarm is switched off", async () => {
    chat.swarmEnabled = true;
    await render();
    await act(async () => radio("Swarm")!.click());
    expect(picked()).toBe("Swarm");
    chat.swarmEnabled = false;
    await reopen();
    expect(picked()).toBe("Build");
  });
});

describe("typing in the composer", () => {
  it("re-renders none of the messages above it", async () => {
    expect(chat.renders).toBeGreaterThanOrEqual(200);
    chat.renders = 0;
    for (const text of ["m", "ma", "mak", "make", "make it blue"]) await type(text);
    expect(textarea().value).toBe("make it blue");
    expect(chat.renders).toBe(0);
  });
});

describe("sending", () => {
  it("sends the text with the selected code, and clears both", async () => {
    await act(async () => addChatContext({ fileName: "App.tsx", content: "const a = 1;", startLine: 3, endLine: 4 }));
    expect(button("Remove App.tsx, lines 3–4")).toBeTruthy();
    await type("explain this");
    await pressEnter();
    await settle();
    expect((await sentBody()).message).toBe("File: App.tsx (Lines 3-4)\n```\nconst a = 1;\n```\n\nexplain this");
    expect(readChatDraft(DRAFT)).toEqual(EMPTY_DRAFT);
  });

  it("gives a refused message back whole, and says how long to wait", async () => {
    post.mockImplementation(async () => json({ error: "Too many requests." }, { status: 429, headers: { "Retry-After": "42" } }));
    await act(async () => addChatContext({ fileName: "App.tsx", content: "const a = 1;", startLine: 3, endLine: 4 }));
    await type("make it blue");
    await pressEnter();
    await settle();
    expect(textarea().value).toBe("make it blue");
    expect(readChatDraft(DRAFT).contexts).toHaveLength(1);
    expect(host.querySelector("[role=alert]")!.textContent).toMatch(/Try again in 4[12] seconds/);
    await act(async () => button("Dismiss")!.click());
    expect(host.querySelector("[role=alert]")).toBeNull();
  });

  it("keeps a message that holds a key, and points at the button that stores it", async () => {
    const text = `Use sk_live_${"a1B2c3D4e5F6g7H8i9J0k1L2"}`;
    await type(text);
    await pressEnter();
    await settle();
    expect(post).not.toHaveBeenCalled();
    expect(textarea().value).toBe(text);
    expect(host.textContent).toContain("This message holds a key.");
    expect(vi.mocked(toast.error).mock.lastCall?.[0]).toContain("Store it with the button");
  });

  it("says offline when offline, without a request", async () => {
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    await type("make it blue");
    await pressEnter();
    await settle();
    expect(post).not.toHaveBeenCalled();
    expect(host.querySelector("[role=alert]")!.textContent).toContain("You're offline");
    expect(textarea().value).toBe("make it blue");
    vi.restoreAllMocks();
  });

  it("carries the draft into the conversation the first send creates", async () => {
    chat.conversations = [];
    await render();
    post.mockImplementation(async () => json({ error: "no" }, { status: 500 }));
    chat.create.mockImplementationOnce(async () => {
      chat.conversations = [{ _id: "c1", title: "Chat" }];
      return "c1";
    });
    await type("first message");
    expect(readChatDraft(NEW_DRAFT).text).toBe("first message");
    await pressEnter();
    await settle();
    expect((await sentBody()).conversationId).toBe("c1");
    expect(readChatDraft(NEW_DRAFT).text).toBe("");
    expect(readChatDraft(DRAFT).text).toBe("first message");
    expect(textarea().value).toBe("first message");
  });

  it("toasts a failed send after the project is left, instead of staying silent", async () => {
    let reject!: (error: Error) => void;
    post.mockImplementation(
      () =>
        new Promise((_, fail) => {
          reject = fail;
        }),
    );
    await type("make it blue");
    await pressEnter();
    await act(async () => root.unmount());
    await act(async () => reject(new TypeError("Failed to fetch")));
    await settle();
    expect(toast.warning.mock.calls.length + toast.error.mock.calls.length).toBeGreaterThan(0);
    root = createRoot(host);
    await render();
  });

  it("keeps the unanswered-send warning after a reload", async () => {
    post.mockImplementation(async () => {
      throw new TypeError("Failed to fetch");
    });
    await type("make it blue");
    await pressEnter();
    await settle();
    expect(host.querySelector("[role=alert]")!.textContent).toContain("may already be sent");
    expect(readChatDraft(DRAFT).unconfirmed).toBe(true);
    await act(async () => root.unmount());
    root = createRoot(host);
    await render();
    expect(textarea().value).toBe("make it blue");
    expect(host.querySelector("[role=alert]")!.textContent).toContain("may already be sent");
    await type("make it blue please");
    expect(host.querySelector("[role=alert]")).toBeNull();
  });

  it("does not send while an existing conversation's messages are still loading", async () => {
    chat.messagesReady = false;
    await render();
    await type("make it blue");
    expect(button("Send")!.disabled).toBe(true);
    await pressEnter();
    await act(async () => button("Send")!.click());
    await settle();
    expect(post).not.toHaveBeenCalled();
    expect(textarea().value).toBe("make it blue");
    expect(button("Stop")).toBeNull();
  });

  it("loads a run's live steps without waiting for the messages, so old steps don't animate in", async () => {
    chat.messagesReady = false;
    chat.activeRun.mockClear();
    await act(async () => root.render(null));
    await render();
    expect(chat.activeRun).toHaveBeenCalledWith("p1");
  });

  it("sends once those messages arrive and no run is going", async () => {
    chat.messagesReady = false;
    await render();
    await type("make it blue");
    await pressEnter();
    expect(post).not.toHaveBeenCalled();
    chat.messagesReady = true;
    await render();
    await pressEnter();
    await settle();
    expect(post).toHaveBeenCalledTimes(1);
    expect((await sentBody()).message).toBe("make it blue");
  });

  it("queues once those messages arrive and a run is still going", async () => {
    chat.messagesReady = false;
    await render();
    await type("add a footer");
    await pressEnter();
    expect(post).not.toHaveBeenCalled();
    chat.messages = [...history, { ...history[1], _id: "run", content: "", status: "processing" }];
    chat.messagesReady = true;
    await render();
    await pressEnter();
    await settle();
    expect((await sentBody()).message).toBe("add a footer");
  });

  it("does not send or create a conversation while the conversation list is still loading", async () => {
    chat.conversations = undefined;
    chat.create.mockClear();
    await render();
    await type("make it blue");
    expect(button("Send")!.disabled).toBe(true);
    await pressEnter();
    await act(async () => button("Send")!.click());
    await settle();
    expect(post).not.toHaveBeenCalled();
    expect(chat.create).not.toHaveBeenCalled();
    expect(textarea().value).toBe("make it blue");
    chat.conversations = [{ _id: "c1", title: "Chat" }];
    chat.messages = [...history, { ...history[1], _id: "run", content: "", status: "processing" }];
    await render();
    expect(textarea().value).toBe("make it blue");
    await pressEnter();
    await settle();
    expect((await sentBody()).message).toBe("make it blue");
  });

  it("sends when the conversation list has loaded empty", async () => {
    chat.conversations = [];
    chat.messagesReady = false;
    await render();
    post.mockImplementation(async () => json({ error: "no" }, { status: 500 }));
    chat.create.mockImplementationOnce(async () => {
      chat.conversations = [{ _id: "c1", title: "Chat" }];
      return "c1";
    });
    await type("first message");
    expect(button("Send")!.disabled).toBe(false);
    await pressEnter();
    await settle();
    expect((await sentBody()).conversationId).toBe("c1");
  });

  it("sends when there is no conversation yet, so the skipped messages query does not lock the box", async () => {
    chat.conversations = [];
    chat.messagesReady = false;
    await render();
    post.mockImplementation(async () => json({ error: "no" }, { status: 500 }));
    chat.create.mockImplementationOnce(async () => {
      chat.conversations = [{ _id: "c1", title: "Chat" }];
      return "c1";
    });
    await type("first message");
    expect(button("Send")!.disabled).toBe(false);
    await pressEnter();
    await settle();
    expect((await sentBody()).conversationId).toBe("c1");
  });

  it("does not sit on a locked box when the messages query fails", async () => {
    chat.messagesFailed = true;
    await expect(render()).rejects.toThrow("messages query failed");
  });

  it("counts a 500 as sent when the message is already in the chat", async () => {
    let release!: () => void;
    post.mockImplementation(
      () =>
        new Promise((resolve) => {
          release = () => resolve(json({ error: "no" }, { status: 500 }));
        }),
    );
    await type("make it blue");
    await pressEnter();
    chat.messages = [...history, { ...history[0], _id: "saved", content: "make it blue" }];
    await render();
    await act(async () => release());
    await settle();
    expect(host.querySelector("[role=alert]")).toBeNull();
    expect(textarea().value).toBe("");
  });

  it("puts the typed text back after switching conversation during a send", async () => {
    chat.conversations = [
      { _id: "c1", title: "Chat" },
      { _id: "c2", title: "Other" },
    ];
    await render();
    let release!: () => void;
    post.mockImplementation(
      () =>
        new Promise((resolve) => {
          release = () => resolve(json({ error: "no" }, { status: 500 }));
        }),
    );
    await type("make it blue");
    await pressEnter();
    await openConversation("Other");
    expect(textarea().value).toBe("");
    await act(async () => release());
    await settle();
    await openConversation("Chat");
    expect(readChatDraft(DRAFT).text).toBe("make it blue");
    expect(textarea().value).toBe("make it blue");
  });

  it("toasts a refused send after switching conversation, and a send in the other chat keeps that reason", async () => {
    chat.conversations = [
      { _id: "c1", title: "Chat" },
      { _id: "c2", title: "Other" },
    ];
    await render();
    let release!: () => void;
    post.mockImplementation(
      () =>
        new Promise((resolve) => {
          release = () => resolve(json({ error: "Too many requests." }, { status: 429, headers: { "Retry-After": "42" } }));
        }),
    );
    await type("make it blue");
    await pressEnter();
    await openConversation("Other");
    await act(async () => release());
    await settle();
    expect(toast.error.mock.calls.length + toast.warning.mock.calls.length).toBeGreaterThan(0);
    post.mockImplementation(async () => json({ success: true }));
    await type("hello from B");
    await pressEnter();
    await settle();
    await openConversation("Chat");
    expect(textarea().value).toBe("make it blue");
    expect(host.querySelector("[role=alert]")!.textContent).toMatch(/Try again in 4[12] seconds/);
  });

  it("toasts a refused send when the composer remounts mid-send", async () => {
    let reject!: (error: Error) => void;
    post.mockImplementation(
      () =>
        new Promise((_, fail) => {
          reject = fail;
        }),
    );
    await type("make it blue");
    await pressEnter();
    await act(async () => root.unmount());
    root = createRoot(host);
    await render();
    await act(async () => reject(new TypeError("Failed to fetch")));
    await settle();
    expect(toast.warning.mock.calls.length + toast.error.mock.calls.length).toBeGreaterThan(0);
  });

  it("sends a message during a run that has been quiet for 11 minutes, and leaves Stop in place", async () => {
    await startRun(Date.now() - 11 * 60_000);
    await type("add a footer");
    await pressEnter();
    await settle();
    expect((await sentBody()).message).toBe("add a footer");
    expect(post).toHaveBeenCalledTimes(1);
    expect(button("Stop")).toBeTruthy();
  });

  it("says why Enter does nothing while a send is still waiting and no run has started", async () => {
    let release!: () => void;
    post.mockImplementation(
      () =>
        new Promise((resolve) => {
          release = () => resolve(json({ success: true }));
        }),
    );
    await type("make it blue");
    await pressEnter();
    await type("and a footer");
    await pressEnter();
    await settle();
    expect(toast.error.mock.calls.length + toast.info.mock.calls.length + toast.warning.mock.calls.length).toBeGreaterThan(0);
    expect(textarea().value).toBe("and a footer");
    expect(post.mock.calls.filter(([request]) => String(typeof request === "string" ? request : request?.url).includes("/api/messages"))).toHaveLength(1);
    await act(async () => release());
    await settle();
  });

  it("keeps only the new words after typing while attached images are read", async () => {
    const RealFileReader = FileReader;
    vi.stubGlobal(
      "FileReader",
      class extends RealFileReader {
        readAsDataURL(blob: Blob) {
          setTimeout(() => super.readAsDataURL(blob), 40);
        }
      },
    );
    await attachImage();
    await type("look at this");
    await pressEnter();
    await type("look at this please");
    await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 80))));
    await settle();
    expect(textarea().value).toBe(" please");
    expect(readChatDraft(DRAFT).text).toBe(" please");
  });

  it("does not write a failed send back after sign-out cleared the drafts", async () => {
    let release!: () => void;
    post.mockImplementation(
      () =>
        new Promise((resolve) => {
          release = () => resolve(json({ error: "no" }, { status: 500 }));
        }),
    );
    await type("make it blue");
    await pressEnter();
    await act(async () => clearAllChatDrafts());
    await act(async () => release());
    await settle();
    expect(readChatDraft(DRAFT).text).toBe("");
  });

  it("keeps images attached in the other chat when the first send succeeds", async () => {
    chat.conversations = [
      { _id: "c1", title: "Chat" },
      { _id: "c2", title: "Other" },
    ];
    await render();
    let release!: () => void;
    post.mockImplementation(
      () =>
        new Promise((resolve) => {
          release = () => resolve(json({ success: true }));
        }),
    );
    await type("make it blue");
    await pressEnter();
    await openConversation("Other");
    await attachImage("other.png");
    expect(host.querySelector("[data-testid=composer-attachments]")).toBeTruthy();
    await act(async () => release());
    await settle();
    expect(host.querySelector("[data-testid=composer-attachments]")).toBeTruthy();
    expect(host.textContent).toContain("other.png");
  });

  it("puts text typed after New conversation into the new chat, not the old one", async () => {
    let finish!: (id: string) => void;
    chat.create.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    await act(async () => button("New conversation")!.click());
    await type("for the new chat");
    expect(readChatDraft(DRAFT).text).toBe("");
    chat.conversations = [
      { _id: "c2", title: "New conversation" },
      { _id: "c1", title: "Chat" },
    ];
    await act(async () => finish("c2"));
    await settle();
    expect(readChatDraft(chatDraftKey("p1", "c2")).text).toBe("for the new chat");
    expect(readChatDraft(DRAFT).text).toBe("");
    expect(textarea().value).toBe("for the new chat");
  });

  it("does not send to the old chat when Enter is pressed while New conversation is still creating", async () => {
    let finish!: (id: string) => void;
    chat.create.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    await act(async () => button("New conversation")!.click());
    await type("for the new chat");
    await pressEnter();
    await settle();
    expect(toast.info.mock.calls.some(([message]) => String(message).includes("new conversation"))).toBe(true);
    expect(post.mock.calls.filter(([request]) => String(typeof request === "string" ? request : request?.url).includes("/api/messages"))).toHaveLength(0);
    expect(textarea().value).toBe("for the new chat");
    chat.conversations = [
      { _id: "c2", title: "New conversation" },
      { _id: "c1", title: "Chat" },
    ];
    await act(async () => finish("c2"));
    await settle();
  });

  it("sends nothing from the pending new chat while a run is going", async () => {
    await startRun();
    let finish!: (id: string) => void;
    chat.create.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    await act(async () => button("New conversation")!.click());
    await type("why is it slow?");
    await pressEnter();
    await settle();
    expect(toast.info.mock.calls.some(([message]) => String(message).includes("new conversation"))).toBe(true);
    expect(post).not.toHaveBeenCalled();
    expect(textarea().value).toBe("why is it slow?");
    chat.conversations = [
      { _id: "c2", title: "New conversation" },
      { _id: "c1", title: "Chat" },
    ];
    await act(async () => finish("c2"));
    await settle();
  });

  it("shows the other chat's draft if the user switches away while New conversation is creating", async () => {
    chat.conversations = [
      { _id: "c1", title: "Chat" },
      { _id: "c2", title: "Other" },
    ];
    await render();
    updateChatDraft(chatDraftKey("p1", "c2"), { text: "saved in other" });
    let finish!: (id: string) => void;
    chat.create.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    await act(async () => button("New conversation")!.click());
    await type("for the new chat");
    await openConversation("Other");
    expect(textarea().value).toBe("saved in other");
    post.mockImplementation(async () => json({ success: true }));
    await type("from other");
    await pressEnter();
    await settle();
    expect((await sentBody()).conversationId).toBe("c2");
    chat.conversations = [
      { _id: "c3", title: "New conversation" },
      { _id: "c1", title: "Chat" },
      { _id: "c2", title: "Other" },
    ];
    await act(async () => finish("c3"));
    await settle();
  });

  it("creates only one conversation when New conversation is clicked twice", async () => {
    chat.create.mockClear();
    let finish!: (id: string) => void;
    chat.create.mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    await act(async () => button("New conversation")!.click());
    await act(async () => button("New conversation")!.click());
    expect(chat.create).toHaveBeenCalledTimes(1);
    chat.conversations = [
      { _id: "c2", title: "New conversation" },
      { _id: "c1", title: "Chat" },
    ];
    await act(async () => finish("c2"));
    await settle();
  });

  it("does not write an outside queued message back after sign-out cleared the drafts", async () => {
    let reject!: (error: Error) => void;
    post.mockImplementation(
      () =>
        new Promise((_, fail) => {
          reject = fail;
        }),
    );
    await act(async () => useChatStore.getState().queueMessage({ projectId: "p1", text: "fix the header" }));
    await settle();
    await act(async () => clearAllChatDrafts());
    await act(async () => reject(new TypeError("Failed to fetch")));
    await settle();
    expect(readChatDraft(DRAFT).text).toBe("");
  });

  it("lets Enter pick a skill while a send is waiting, instead of the still-sending toast", async () => {
    let release!: () => void;
    post.mockImplementation(
      () =>
        new Promise((resolve) => {
          release = () => resolve(json({ success: true }));
        }),
    );
    await type("make it blue");
    await pressEnter();
    await type("/");
    await pressEnter();
    expect(toast.info.mock.calls.some(([message]) => String(message).includes("finishes sending"))).toBe(false);
    expect(textarea().value).toBe("/review ");
    await act(async () => release());
    await settle();
  });

  it("does not show the still-sending toast when Enter confirms an IME word", async () => {
    let release!: () => void;
    post.mockImplementation(
      () =>
        new Promise((resolve) => {
          release = () => resolve(json({ success: true }));
        }),
    );
    await type("make it blue");
    await pressEnter();
    await type("and a footer");
    await act(async () => {
      textarea().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true, isComposing: true }));
    });
    expect(toast.info.mock.calls.some(([message]) => String(message).includes("finishes sending"))).toBe(false);
    expect(textarea().value).toBe("and a footer");
    await act(async () => release());
    await settle();
  });

  it("sends once when Enter is pressed twice while images are still being read", async () => {
    const RealFileReader = FileReader;
    vi.stubGlobal(
      "FileReader",
      class extends RealFileReader {
        readAsDataURL(blob: Blob) {
          setTimeout(() => super.readAsDataURL(blob), 40);
        }
      },
    );
    const file = new File([new Uint8Array([137, 80, 78, 71])], "shot.png", { type: "image/png" });
    const input = host.querySelector<HTMLInputElement>('input[aria-label="Message attachments"]')!;
    await act(async () => {
      Object.defineProperty(input, "files", { value: [file] });
      input.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await type("look at this");
    await pressEnter();
    await pressEnter();
    await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 80))));
    await settle();
    expect(
      post.mock.calls.filter(([request]) => String(typeof request === "string" ? request : request?.url).includes("/api/messages")),
    ).toHaveLength(1);
  });
});

describe("attached pictures", () => {
  let database: ReturnType<typeof createFakeIndexedDb>;
  /** Answers the send itself; reading and uploading the pictures always work. */
  let answer: ((response: Response) => Promise<void>) | undefined;
  const refused = () => json({ error: "Too many requests." }, { status: 429 });
  const chips = () =>
    [...host.querySelectorAll('[data-testid="composer-attachments"] img')].map((image) => image.getAttribute("alt"));
  const send = async (text: string) => {
    await type(text);
    await submit();
  };
  /** Pictures are read and uploaded before the message goes. */
  const submit = async () => {
    answer = undefined;
    await pressEnter();
    await vi.waitFor(async () => {
      await settle();
      expect(answer).toBeDefined();
    });
  };

  beforeEach(async () => {
    database = createFakeIndexedDb();
    vi.stubGlobal("indexedDB", database);
    chat.conversations = [
      { _id: "c1", title: "Chat" },
      { _id: "c2", title: "Other" },
    ];
    await render();
    post.mockImplementation((request) =>
      String(request?.url).includes("/api/messages")
        ? new Promise((resolve) => {
            answer = async (response) => {
              await act(async () => resolve(response));
              await settle();
            };
          })
        : Promise.resolve(json({ storageId: "stored" })),
    );
  });

  it("stay with their chat when another is opened, and are there on the way back", async () => {
    await attachImage();
    await openConversation("Other");
    expect(chips()).toEqual([]);
    await openConversation("Chat");
    expect(chips()).toEqual(["shot.png"]);
  });

  it("stay with their chat when a new one is started", async () => {
    chat.create.mockImplementationOnce(async () => {
      chat.conversations = [{ _id: "c3", title: "New conversation" }, ...chat.conversations!];
      return "c3";
    });
    await attachImage();
    await act(async () => button("New conversation")!.click());
    await settle();
    expect(chips()).toEqual([]);
    expect(readChatDraft(DRAFT).imageIds).toHaveLength(1);
    expect(readChatDraft(chatDraftKey("p1", "c3")).imageIds).toEqual([]);
  });

  it("come back from an earlier visit, and Send waits for them", async () => {
    database.seed({ id: "saved", file: new File(["x"], "saved.png", { type: "image/png" }), savedAt: Date.now() });
    database.held = true;
    await act(async () => updateChatDraft(DRAFT, { text: "like this", imageIds: ["saved"] }));
    expect(button("Send")!.disabled).toBe(true);
    await act(async () => database.release());
    await settle();
    expect(chips()).toEqual(["saved.png"]);
    expect(button("Send")!.disabled).toBe(false);
  });

  it("leave the box with the message and are deleted once it is sent", async () => {
    await attachImage();
    await settle();
    expect(database.ids()).toHaveLength(1);
    await send("like this");
    expect(chips()).toEqual([]);
    await answer!(json({ success: true }));
    expect(chips()).toEqual([]);
    expect(readChatDraft(DRAFT)).toEqual(EMPTY_DRAFT);
    expect(database.ids()).toEqual([]);
  });

  it("come back with a refused message, and go with the next try", async () => {
    await attachImage();
    await send("like this");
    await answer!(refused());
    expect(chips()).toEqual(["shot.png"]);
    expect(textarea().value).toBe("like this");
    expect(database.ids()).toHaveLength(1);
    await submit();
    expect(await sentBody(post.mock.calls.length - 1)).toMatchObject({ message: "like this", images: ["stored"] });
    await answer!(json({ success: true }));
    expect(chips()).toEqual([]);
  });

  it("return to the chat they were sent from when the send fails after a switch", async () => {
    await attachImage();
    await send("like this");
    await openConversation("Other");
    await attachImage("other.png");
    await answer!(refused());
    expect(chips()).toEqual(["other.png"]);
    await openConversation("Chat");
    expect(chips()).toEqual(["shot.png"]);
    expect(textarea().value).toBe("like this");
  });

  it("are in no box when the send succeeds after a switch", async () => {
    await attachImage();
    await send("like this");
    await openConversation("Other");
    await answer!(json({ success: true }));
    expect(chips()).toEqual([]);
    await openConversation("Chat");
    expect(chips()).toEqual([]);
    expect(database.ids()).toEqual([]);
  });

  it("don't stay in the box when the message is in the chat but its reply failed to start", async () => {
    await attachImage();
    await send("like this");
    await answer!(json({ error: "The agent could not start.", code: "dispatch_failed" }, { status: 503 }));
    expect(textarea().value).toBe("");
    expect(chips()).toEqual([]);
  });

  it("follow a refused first message into the chat it created", async () => {
    chat.conversations = [];
    await render();
    chat.create.mockImplementationOnce(async () => {
      chat.conversations = [{ _id: "c1", title: "Chat" }];
      return "c1";
    });
    await attachImage();
    await send("first message");
    await answer!(refused());
    expect(chips()).toEqual(["shot.png"]);
    expect(readChatDraft(NEW_DRAFT)).toEqual(EMPTY_DRAFT);
    expect(readChatDraft(DRAFT)).toMatchObject({ text: "first message", imageIds: [expect.any(String)] });
  });

  it("don't come back when sign-out happens during the send", async () => {
    await attachImage();
    await send("like this");
    await act(async () => clearAllChatDrafts());
    await answer!(refused());
    expect(chips()).toEqual([]);
    expect(readChatDraft(DRAFT)).toEqual(EMPTY_DRAFT);
    expect(database.ids()).toEqual([]);
  });

  it("can be more than fit after a refused message, which says how many to remove", async () => {
    for (const name of ["1.png", "2.png", "3.png", "4.png"]) await attachImage(name);
    await send("like these");
    await attachImage("5.png");
    await answer!(refused());
    expect(chips()).toEqual(["1.png", "2.png", "3.png", "4.png", "5.png"]);
    expect(host.textContent).toContain("A message can have 4 images. Remove 1 to send.");
    expect(button("Send")!.disabled).toBe(true);
    await act(async () => button("Remove 5.png")!.click());
    expect(button("Send")!.disabled).toBe(false);
  });
});

describe("a slow server", () => {
  /** Answers after `ms`, or fails when the browser gives up first, as fetch does. */
  const answerAfter = (ms: number) =>
    post.mockImplementation(
      (request) =>
        new Promise((resolve, reject) => {
          setTimeout(() => resolve(json({ success: true })), ms);
          request.signal.addEventListener("abort", () => reject(request.signal.reason));
        }),
    );
  const pass = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("counts an answer after more than 10 seconds as sent, asking once", async () => {
    answerAfter(25_000);
    await type("make it blue");
    await pressEnter();
    await pass(30_000);
    expect(host.querySelector("[role=alert]")).toBeNull();
    expect(textarea().value).toBe("");
    expect(post).toHaveBeenCalledTimes(1);
  });

  it("asks to check the chat when no answer comes, without sending again", async () => {
    answerAfter(500_000);
    await type("make it blue");
    await pressEnter();
    await pass(200_000);
    const notice = host.querySelector("[role=alert]")!.textContent!;
    expect(notice).toContain("Check the chat before you send it again");
    expect(notice).not.toMatch(/fail/i);
    expect(textarea().value).toBe("make it blue");
    expect(post).toHaveBeenCalledTimes(1);
  });

  it("counts it as sent when the message is already in the chat", async () => {
    answerAfter(500_000);
    await type("make it blue");
    await pressEnter();
    chat.messages = [...history, { ...history[0], _id: "saved", content: "make it blue" }];
    await render();
    await pass(200_000);
    expect(host.querySelector("[role=alert]")).toBeNull();
    expect(textarea().value).toBe("");
    expect(post).toHaveBeenCalledTimes(1);
  });

  it("puts an unanswered queued message back in the box", async () => {
    answerAfter(500_000);
    await act(async () => useChatStore.getState().queueMessage({ projectId: "p1", text: "fix the header" }));
    await pass(200_000);
    expect(textarea().value).toBe("fix the header");
    expect(post).toHaveBeenCalledTimes(1);
    expect(useChatStore.getState().queuedMessage).toBeNull();
  });
});

describe("during a run", () => {
  it("asks for a second Esc, except on a phone where the hint would cover the tabs", async () => {
    vi.stubGlobal("innerWidth", 1280);
    await startRun();
    await act(async () => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(toast).toHaveBeenCalledWith("Press Esc again to stop", expect.objectContaining({ id: "esc-to-stop" }));

    chat.messages = history;
    chat.projectRunning = false;
    await render();

    toast.mockClear();
    vi.stubGlobal("innerWidth", 375);
    await startRun();
    await act(async () => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(toast).not.toHaveBeenCalled();

    chat.messages = history;
    chat.projectRunning = false;
    await render();
  });

  it("keeps Stop focused while stopping, and ignores a second click", async () => {
    await startRun();
    await act(async () => void (await new Promise((resolve) => setTimeout(resolve, STOP_GRACE_MS + 50))));
    let release!: () => void;
    post.mockImplementation(async (request) => {
      if (String(request.url).includes("/api/messages/cancel")) {
        await new Promise<void>((resolve) => {
          release = resolve;
        });
      }
      return json({ success: true });
    });
    const stop = button("Stop")!;
    stop.focus();
    expect(document.activeElement).toBe(stop);
    await act(async () => stop.click());
    await settle();
    const stopping = [...host.querySelectorAll("button")].find((element) => element.textContent === "Stopping…")!;
    expect(stopping.getAttribute("aria-disabled")).toBe("true");
    expect(stopping.disabled).toBe(false);
    expect(document.activeElement).toBe(stopping);
    expect([...host.querySelectorAll("[role=status]")].some((element) => element.textContent === "Stopping the run")).toBe(true);
    await act(async () => stopping.click());
    await settle();
    expect(post.mock.calls.filter(([request]) => String(request.url).includes("/api/messages/cancel"))).toHaveLength(1);
    release();
  });

  it("sends with the mode and pictures picked now, shows it as waiting and not in the chat", async () => {
    await startRun();
    let release!: () => void;
    post.mockImplementation(() => new Promise((resolve) => {
      release = () => resolve(json({ success: true, queued: true }));
    }));
    await act(async () => host.querySelector<HTMLButtonElement>('[role=radio][aria-label="Ask / Plan"]')!.click());
    expect(button("Queue message")!.disabled).toBe(true);
    await pressEnter();
    expect(post).not.toHaveBeenCalled();
    await type("why is it slow?");
    chat.renders = 0;
    await pressEnter();
    expect(await sentBody()).toMatchObject({ message: "why is it slow?", mode: "plan" });
    expect(textarea().value).toBe("");
    expect(host.querySelector("[aria-label='Waiting messages']")!.textContent).toContain("why is it slow?");
    await act(async () => release());
    await settle();
    expect(host.querySelector("[aria-label='Waiting messages']")).toBeNull();
    expect(host.querySelector("[role=alert]")).toBeNull();
  });

  it("sends into the run or after it, as picked, and remembers the choice", async () => {
    const setItem = vi.fn();
    vi.stubGlobal("localStorage", { getItem: () => null, setItem, removeItem: vi.fn() });
    await startRun();
    const choose = async (name: string) => {
      const trigger = button("When to send during a run")!;
      await act(async () => { trigger.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
      const item = document.querySelector<HTMLElement>(`[role=menuitemradio][aria-label="${name}"]`)!;
      const checked = item.getAttribute("aria-checked");
      await act(async () => item.click());
      return checked;
    };
    await type("add a footer");
    await pressEnter();
    await settle();
    expect((await sentBody()).delivery).toBe("after");

    expect(await choose("Add to this work")).toBe("false");
    expect(setItem).toHaveBeenCalledWith("codenaya:delivery", "steer");
    expect(button("Add to this work")).toBeTruthy();
    await type("make it blue");
    await pressEnter();
    await settle();
    expect((await sentBody(1)).delivery).toBe("steer");

    // It says nothing about a message that starts a run.
    chat.messages = history;
    await render();
    expect(host.querySelector("[aria-label='When to send during a run']")).toBeNull();
    await type("next thing");
    await pressEnter();
    await settle();
    expect(await sentBody(2)).not.toHaveProperty("delivery");
    await startRun();
    expect(await choose("After this")).toBe("false");
  });

  it("shows a message the run has read inside its reply, which stays the last one", async () => {
    await startRun();
    const reply = chat.messages.at(-1)!;
    chat.messages = [...chat.messages.slice(0, -1), { ...history[0], _id: "s1", content: "Use blue", steeredInto: "run" }, reply];
    chat.renders = 0;
    await render();
    expect(host.querySelectorAll("[data-added]")).toHaveLength(1);
    expect(host.querySelector("[data-added=s1]")).toBeTruthy();
  });

  describe("with a question asked beside it (ADR 0024)", () => {
    const question = { ...history[0], _id: "q", content: "Why?", aside: true };
    const answer = (status: string) => ({ ...history[1], _id: "answer", content: "", mode: "plan", aside: true, status });
    const stops = () => post.mock.calls.filter(([request]) => String(request.url).includes("/api/messages/cancel"));

    it("sends it as picked and shows it in the chat, not as waiting", async () => {
      await startRun();
      const choose = async (name: string) => {
        await act(async () => { button("When to send during a run")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
        await act(async () => document.querySelector<HTMLElement>(`[role=menuitemradio][aria-label="${name}"]`)!.click());
      };
      await choose("Ask now");
      expect(button("Ask now")!.textContent).toBe("Ask");
      let release!: () => void;
      post.mockImplementation(() => new Promise((resolve) => { release = () => resolve(json({ success: true })); }));
      await type("why is it slow?");
      await pressEnter();
      expect((await sentBody()).delivery).toBe("aside");
      expect(host.querySelector("[aria-label='Waiting messages']")).toBeNull();
      await act(async () => release());
      await settle();
      // The choice is remembered beyond this test.
      await choose("After this");
    });

    it("puts the text back with the reason when one is being answered", async () => {
      await startRun();
      post.mockImplementation(async () => json({ error: "An answer is already being written.", code: "already_answering" }, { status: 409 }));
      await type("and why?");
      await pressEnter();
      await settle();
      expect(textarea().value).toBe("and why?");
      expect(host.querySelector("[role=alert]")!.textContent).toContain("already being written");
    });

    it("keeps the run's own state while an answer is open or done", async () => {
      await startRun();
      const run = chat.messages.at(-1)!;
      for (const status of ["processing", "completed"]) {
        chat.messages = [...history, run, question, answer(status)];
        await render();
        expect(button("Stop")).toBeTruthy();
        expect(button("When to send during a run")).toBeTruthy();
      }
    });

    it("can stop an answer that outlives the run, while a message is sent as usual", async () => {
      await startRun();
      const done = { ...chat.messages.at(-1)!, content: "Built it.", status: "completed" };
      chat.messages = [...history, done, question, answer("processing")];
      await render();
      expect(button("When to send during a run")).toBeNull();
      expect(button("Send")).toBeTruthy();
      expect(button("Stop")).toBeTruthy();
      // Its Retry and next steps stay in reach.
      expect(chat.latest).toContain("run");
      vi.spyOn(Date, "now").mockReturnValue(Date.now() + 60_000);
      await act(async () => button("Stop")!.click());
      await settle();
      expect(stops()).toHaveLength(1);
      vi.mocked(Date.now).mockRestore();
    });

    it("asks a failed one again beside the run", async () => {
      await startRun();
      chat.messages = [...chat.messages, question, answer("completed")];
      await render();
      await act(async () => chat.reply!.onRetry());
      await settle();
      expect(await sentBody()).toMatchObject({ message: "Why?", mode: "plan", delivery: "aside" });
    });
  });

  it("puts a message back in the box when too many wait", async () => {
    await startRun();
    post.mockImplementation(async () => json({ error: "10 messages are already waiting.", code: "queue_full" }, { status: 409 }));
    await type("one more");
    await pressEnter();
    await settle();
    expect(textarea().value).toBe("one more");
    expect(host.querySelector("[role=alert]")!.textContent).toContain("already waiting");
  });

  it("counts an unanswered send as sent when it waits in the queue", async () => {
    await startRun();
    let reject!: (error: Error) => void;
    post.mockImplementation(() => new Promise((_, fail) => {
      reject = fail;
    }));
    await type("add a footer");
    await pressEnter();
    chat.queue = [waits("q1", "add a footer")];
    await render();
    await act(async () => reject(new TypeError("Failed to fetch")));
    await settle();
    expect(host.querySelector("[role=alert]")).toBeNull();
    expect(textarea().value).toBe("");
  });

  it("moves focus back to the textarea after dismissing a failed send", async () => {
    post.mockImplementation(async () => json({ error: "Too many requests." }, { status: 429, headers: { "Retry-After": "42" } }));
    await type("make it blue");
    await pressEnter();
    await settle();
    await act(async () => button("Dismiss")!.click());
    expect(document.activeElement).toBe(textarea());
  });
});

describe("a reply's own buttons", () => {
  // `onRetry` ends with its send, so it is not awaited here.
  it("sends a retried prompt once, however often it is clicked", async () => {
    let answer: (response: Response) => void = () => {};
    post.mockImplementation(() => new Promise((resolve) => { answer = resolve; }));
    await act(async () => { void chat.reply!.onRetry(); void chat.reply!.onRetry(); });
    await act(async () => void chat.reply!.onRetry());
    await settle();
    expect(post).toHaveBeenCalledTimes(1);
    expect((await sentBody()).message).toBe("message 198");
    await act(async () => answer(json({ success: true })));
    await settle();
    await act(async () => void chat.reply!.onRetry());
    await settle();
    expect(post).toHaveBeenCalledTimes(2);
  });

  it("adds a next step after typed text, not over it", async () => {
    await type("make it blue");
    await act(async () => chat.reply!.onSuggestion("Add a footer"));
    expect(textarea().value).toBe("make it blue\nAdd a footer");
  });
});

it("remembers the user's words, not the file attached to them", async () => {
  chat.notes = [];
  const content = `${contextText(documentContext("prices.csv", "bread,3\n".repeat(100)))}\n\nAlways use these prices.`;
  chat.messages = [{ ...history[0], content }, history[1]];
  await render();
  await act(async () => chat.remember!());
  expect(document.querySelector<HTMLTextAreaElement>('textarea[aria-label="Note"]')!.value).toBe("Always use these prices.");
});

it("stays in the chosen chat when the window's width mounts the panel elsewhere", async () => {
  chat.conversations = [{ _id: "c1", title: "Chat" }, { _id: "c2", title: "Older" }];
  await render();
  await openConversation("Older");
  await act(async () => root.render(null));
  await render();
  await type("for the older chat");
  expect(readChatDraft(chatDraftKey("p1", "c2")).text).toBe("for the older chat");
});

it("comes back to the chosen chat after a reload, and to the newest when that one is gone", async () => {
  const saved = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => saved.get(key) ?? null,
    setItem: (key: string, value: string) => void saved.set(key, value),
    removeItem: (key: string) => void saved.delete(key),
  });
  chat.conversations = [{ _id: "c1", title: "Chat" }, { _id: "c2", title: "Older" }];
  await render();
  await openConversation("Older");
  const reload = async () => {
    await act(async () => root.render(null));
    useChatStore.setState({ selectedConversations: {} });
    await render();
  };
  await reload();
  await type("for the older chat");
  expect(readChatDraft(chatDraftKey("p1", "c2")).text).toBe("for the older chat");

  chat.conversations = [{ _id: "c1", title: "Chat" }];
  await reload();
  await type("for the newest chat");
  expect(readChatDraft(DRAFT).text).toBe("for the newest chat");
});

it("does not draw the messages again when a file is opened", async () => {
  const before = chat.renders;
  await act(async () => useEditorStore.getState().openFile("p1" as Id<"projects">, "f1" as Id<"files">, { pinned: true }));
  expect(chat.renders).toBe(before);
});

describe("running the last request again", () => {
  const runAgain = () => [...document.querySelectorAll("button")].find(({ textContent }) => textContent === "Run again");

  it("sends it with what it replaces, and leaves the draft alone", async () => {
    await type("not yet");
    await act(async () => chat.reply!.onRerun!());
    await act(async () => runAgain()!.click());
    await settle();
    expect(await sentBody()).toMatchObject({
      message: "message 198", replace: { messageId: "m198", checkpointId: null, lastSeenId: "m199" },
    });
    expect(runAgain()).toBeUndefined();
    expect(textarea().value).toBe("not yet");
  });

  it("keeps the window open and says why when the server refuses", async () => {
    post.mockImplementation(async () => json({ error: "The chat changed.", code: "rerun_changed" }, { status: 409 }));
    await act(async () => chat.reply!.onRerun!());
    await act(async () => runAgain()!.click());
    await settle();
    expect(toast.error).toHaveBeenCalledWith("The chat changed.");
    expect(runAgain()!.disabled).toBe(false);
  });

  it("keeps the run's own model for a Continue message on Auto", async () => {
    const modelId = "anthropic/claude-sonnet-5.6";
    await act(async () => setModel({ modelId: "auto" }));
    const sent = async (content: string) => {
      chat.messages = [...history.slice(0, -2), { ...history[198], content }, { ...history[199], runModel: { modelId, label: "Sonnet" } }];
      await render();
      post.mockClear();
      await act(async () => chat.reply!.onRerun!());
      await act(async () => runAgain()!.click());
      await settle();
      return (await sentBody()).model;
    };
    expect(await sent("Continue where you stopped.")).toEqual({ modelId });
    expect(await sent("Make it blue")).toEqual({ modelId: "auto" });
  });

  it("is not offered during a run", async () => {
    await startRun();
    expect(chat.reply?.onRerun).toBeUndefined();
  });
});

describe("the waiting messages", () => {
  const PAUSED = "You stopped the run.";
  const statuses = () => [...host.querySelectorAll("[role=status]")].map((element) => element.textContent);
  const edit = async (id: number, text: string) => {
    await act(async () => host.querySelectorAll<HTMLButtonElement>("button[aria-label='Edit queued message']")[id].click());
    const box = host.querySelector<HTMLTextAreaElement>("textarea[aria-label='Edit queued message']")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(box, text);
      box.dispatchEvent(new Event("input", { bubbles: true }));
    });
    return (key: string) =>
      act(async () => void box.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })));
  };

  it("start by themselves during a run, and only wait for a click once paused", async () => {
    chat.queue = [waits("q1", "Add a footer"), waits("q2", "Then a header")];
    await startRun();
    expect(statuses()).toContain("2 queued");
    expect([...byText("Send now"), ...byText("Keep queued")]).toEqual([]);

    chat.queue = chat.queue.map((message) => ({ ...message, paused: PAUSED }));
    await render();
    expect(byText("Keep queued")).toHaveLength(2);
    chat.messages = history;
    chat.projectRunning = false;
    await render();
    expect(statuses()).toContain(`Queue paused. ${PAUSED}`);
    await act(async () => byText("Send now")[1].click());
    await settle();
    expect(post.mock.calls[0][0].url).toContain("/api/messages/queued");
    expect(await sentBody()).toEqual({ queuedId: "q2" });
  });

  it("say which of them the run will read, and leave those out of the order", async () => {
    chat.queue = [{ ...waits("s1", "Use blue"), steer: true }, waits("q1", "Add a footer")];
    await startRun();
    expect(statuses()).toContain("1 added to this work, 1 queued");
    const items = [...host.querySelectorAll("[aria-label='Waiting messages'] li")].map((item) => item.textContent);
    expect(items).toEqual(["Use blueRead at the next step", "Add a footer"]);
    expect(button("Move queued message")).toBeNull();
    expect(byText("Combine into one")).toEqual([]);
  });

  it("say why one couldn't be sent", async () => {
    chat.queue = [waits("q1", "Add a footer", PAUSED)];
    await render();
    post.mockImplementation(async () => json({ error: "You have no credits left." }, { status: 402 }));
    await act(async () => byText("Send now")[0].click());
    await settle();
    expect(toast.error).toHaveBeenCalledWith("You have no credits left.");
  });

  it("say so when they wait for another chat's run", async () => {
    chat.queue = [waits("q1", "Add a footer")];
    chat.projectRunning = true;
    await render();
    expect(statuses()).toContain("1 queued. Waiting for the run in another chat.");
    expect(byText("Stop bot")).toEqual([]);
  });

  it("say so when they wait for a bot, and can stop it", async () => {
    chat.queue = [waits("q1", "Add a footer")];
    chat.projectRunning = chat.byBot = true;
    await render();
    expect(statuses()).toContain("1 queued. Waiting for a bot to finish.");
    await act(async () => byText("Stop bot")[0].click());
    await settle();
    expect(post.mock.calls[0][0].url).toContain("/api/messages/cancel");
    expect(await sentBody()).toEqual({ projectId: "p1", source: "button" });
    expect(document.activeElement).toBe(textarea());
  });

  it("are edited in place with Enter, left with Esc, removed and combined", async () => {
    chat.queue = [waits("q1", "Add a footer"), waits("q2", "Then a header")];
    await startRun();
    await (await edit(1, "Then a big header"))("Enter");
    expect(chat.actions.update).toHaveBeenCalledWith({ id: "q2", content: "Then a big header" });
    expect(document.activeElement).toBe(textarea());

    await (await edit(0, "Changed my mind"))("Escape");
    expect(chat.actions.update).toHaveBeenCalledTimes(1);
    expect(textarea().value).toBe("");
    // That Esc was the edit's: it doesn't ask to stop the run.
    expect(toast).not.toHaveBeenCalled();

    await act(async () => button("Remove queued message")!.click());
    expect(chat.actions.remove).toHaveBeenCalledWith({ id: "q1" });
    await act(async () => byText("Combine into one")[0].click());
    expect(chat.actions.combine).toHaveBeenCalledWith({ conversationId: "c1" });
  });

  it("give an edit to the box when its message starts meanwhile", async () => {
    chat.queue = [waits("q1", "Add a footer")];
    await startRun();
    await edit(0, "Add a footer with links");
    chat.queue = [];
    await render();
    expect(textarea().value).toBe("Add a footer with links");
    expect(toast.info).toHaveBeenCalledWith("That message is no longer waiting. Your change is in the box.");
  });

  it("stay as they are when the chat closes during an edit, which is not copied to the box", async () => {
    chat.queue = [waits("q1", "Add a footer")];
    await startRun();
    await edit(0, "Add a footer with links");
    await act(async () => root.render(null));
    expect(toast.info.mock.calls).toEqual([["Your change to the waiting message was not saved."]]);
    expect(readChatDraft(DRAFT).text).toBe("");
  });
});

describe("a goal", () => {
  const goal: ChatGoal = {
    _id: "g1" as Id<"chatGoals">, text: "Every page has a footer", status: "active", round: 2, maxRounds: 5,
    creditsUsed: 7, maxCredits: 20, ownKey: false, updatedAt: 1_000, endReason: undefined,
  };
  const ENTRY = "Work until a goal is reached";
  const row = () => host.querySelector('section[aria-label="Goal"]');
  const field = (id: string) => document.getElementById(id) as HTMLInputElement | HTMLTextAreaElement;
  const fill = (id: string, value: string) =>
    act(async () => {
      const element = field(id);
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(element), "value")!.set!.call(element, value);
      element.dispatchEvent(new Event("input", { bubbles: true }));
    });
  const submit = async () => {
    await act(async () => void field("goal-text").closest("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    await settle();
  };
  const show = async (change: Partial<ChatGoal> = {}) => {
    chat.goal = { ...goal, ...change };
    await render();
  };

  it("starts from its dialog with the user's limits, and leaves the draft alone", async () => {
    await type("half a thought");
    await act(async () => button(ENTRY)!.click());
    expect([field("goal-rounds").value, field("goal-credits").value]).toEqual(["5", "20"]);
    await fill("goal-text", " Every page has a footer ");
    await fill("goal-rounds", "3");
    await fill("goal-credits", "12");
    await submit();
    expect(await sentBody()).toMatchObject({
      conversationId: "c1", message: "Every page has a footer", goal: { maxRounds: 3, maxCredits: 12 },
    });
    expect((await sentBody()).mode).toBeUndefined();
    expect(field("goal-text")).toBeNull();
    expect(textarea().value).toBe("half a thought");
  });

  it("says what is wrong and sends nothing", async () => {
    await act(async () => button(ENTRY)!.click());
    await fill("goal-rounds", "21");
    await fill("goal-credits", "0.5");
    expect(document.querySelectorAll("form [role=alert]")).toHaveLength(0);
    await submit();
    expect([...document.querySelectorAll("form [role=alert]")].map(({ textContent }) => textContent)).toEqual([
      "Write what should be true when the work is done.", "Enter a whole number from 1 to 20.", "Enter a whole number of at least 1.",
    ]);
    expect(post).not.toHaveBeenCalled();
  });

  it("keeps the dialog and its text when the server refuses", async () => {
    post.mockImplementation(async () => json({ error: "A goal is already being worked on.", code: "goal_active" }, { status: 409 }));
    await act(async () => button(ENTRY)!.click());
    await fill("goal-text", "Every page has a footer");
    await submit();
    expect(toast.error).toHaveBeenCalledWith("A goal is already being worked on.");
    expect(field("goal-text").value).toBe("Every page has a footer");
  });

  it("shows its round and credits, and stops on request", async () => {
    await show();
    expect(row()!.textContent).toContain("Every page has a footer");
    expect(row()!.textContent).toContain("Round 2 of 5 · 7 of 20 credits");
    expect(button(ENTRY)).toBeNull();
    await act(async () => byText("Stop goal")[0].click());
    expect(chat.stopGoal).toHaveBeenCalledWith({ goalId: "g1" });
  });

  it("shows no credits on the user's own key", async () => {
    await show({ ownKey: true });
    expect(row()!.textContent).not.toContain("credit");
  });

  it("keeps its waiting round out of the user's list", async () => {
    chat.queue = [waits("q1", "Mine"), { ...waits("q2", "Keep working on the goal"), goal: true }];
    await show();
    expect(row()!.textContent).toContain("Round 2 of 5, waiting");
    expect(host.querySelector('[aria-label="Waiting messages"]')!.textContent).toContain("Mine");
    expect(host.querySelector('[aria-label="Waiting messages"]')!.textContent).not.toContain("Keep working");
  });

  it("says why it ended, until it is dismissed or the user writes again", async () => {
    await show({ status: "stopped", endReason: "It used all its rounds." });
    expect(row()!.textContent).toContain("Goal stopped. It used all its rounds.");
    expect(button(ENTRY)).toBeTruthy();
    await act(async () => row()!.querySelector<HTMLButtonElement>('[aria-label="Dismiss"]')!.click());
    expect(row()).toBeNull();
    await show({ _id: "g2" as Id<"chatGoals">, status: "reached" });
    expect(row()!.textContent).toContain("Goal reached.");
    chat.messages = [...history, { ...history[0], _id: "later", _creationTime: 1_001 }];
    await render();
    expect(row()).toBeNull();
  });
});

describe("while the project is being imported", () => {
  const status = () => host.querySelector("[aria-label='Waiting messages'] [role=status]")?.textContent;
  beforeEach(async () => {
    chat.project = { name: "hello", importStatus: "importing", _creationTime: Date.now() };
    chat.conversations = [];
    chat.messages = [];
    await render();
  });

  it("says a message can be written already, and offers no run controls", async () => {
    expect(status()).toBe("Importing your project. What you send now starts when it is done.");
    await type("Add a footer");
    expect(button("Queue message")!.disabled).toBe(false);
    expect(button("Send")).toBeNull();
    expect(button("Stop")).toBeNull();
    expect(button("When to send during a run")).toBeNull();
  });

  it("shows a sent message as waiting at once, not in the chat", async () => {
    let answer!: (response: Response) => void;
    post.mockImplementation(() => new Promise((resolve) => (answer = resolve)));
    chat.create.mockImplementationOnce(async () => "c1");
    chat.renders = 0;
    await type("Add a footer");
    await pressEnter();
    await settle();
    expect(status()).toBe("1 queued. Starts when the import is done.");
    expect(host.querySelector("[aria-label='Waiting messages'] li")!.textContent).toBe("Add a footer");
    expect(chat.renders).toBe(0);
    const body = await sentBody();
    expect(body).toMatchObject({ conversationId: "c1", message: "Add a footer" });
    expect(body).not.toHaveProperty("delivery");

    chat.conversations = [{ _id: "c1", title: "Chat" }];
    chat.queue = [waits("q1", "Add a footer")];
    await act(async () => answer(json({ success: true, queued: true })));
    await settle();
    expect(status()).toBe("1 queued. Starts when the import is done.");
    // The chat is still empty, so its first page stays.
    expect(host.querySelector("h2")!.textContent).toBe("Continue building hello");
  });

  it("says why a waiting message paused when the import fails, and sends it on a click", async () => {
    chat.project = { name: "hello", importStatus: "failed", _creationTime: Date.now() };
    chat.conversations = [{ _id: "c1", title: "Chat" }];
    chat.queue = [waits("q1", "Add a footer", "The import failed.")];
    await render();
    expect(status()).toBe("Queue paused. The import failed.");
    expect(button("Send")).toBeTruthy();
    await act(async () => byText("Send now")[0].click());
    await settle();
    expect(await sentBody()).toEqual({ queuedId: "q1" });
  });

  it("names the import first, then the bot that still works", async () => {
    chat.projectRunning = chat.byBot = true;
    await render();
    expect(status()).toBe("Importing your project. What you send now starts when it is done.");
    expect(byText("Stop bot")).toHaveLength(0);

    chat.project = { name: "hello", importStatus: "completed", _creationTime: Date.now() };
    chat.conversations = [{ _id: "c1", title: "Chat" }];
    chat.queue = [waits("q1", "Add a footer")];
    await render();
    expect(status()).toBe("1 queued. Waiting for a bot to finish.");
    expect(byText("Stop bot")).toHaveLength(1);
  });

  it("is gone when the import is done and nothing waits", async () => {
    chat.project = { name: "hello", importStatus: "completed", _creationTime: Date.now() };
    await render();
    expect(status()).toBeUndefined();
    expect(button("Send")).toBeTruthy();
  });
});

describe("lead chats", () => {
  const empty = async (lead?: object) => {
    chat.project = { name: "hello", _creationTime: 1 };
    chat.files = [{ _id: "f1", name: "page.tsx", type: "file" }];
    chat.messages = [];
    chat.conversations = [{ _id: "c1", title: "Chat", lead }];
    await render();
  };

  it("diagnoses a stuck run without changing the mode of the project's other chats", async () => {
    chat.messages = [history[0], { ...history[1], stuck: { reason: "repeated-calls" } }];
    chat.conversations = [{ _id: "c1", title: "Chat", lead: {} }];
    await render();
    await act(async () => chat.reply!.onDiagnose());
    expect(textarea().value).toContain("The last run got stuck");
    expect(useChatStore.getState().chosenModes.p1).toBeUndefined();
    // Any other chat goes to Ask / Plan, as its switch shows.
    chat.conversations = [{ _id: "c1", title: "Chat" }];
    await render();
    await act(async () => chat.reply!.onDiagnose());
    expect(useChatStore.getState().chosenModes.p1).toBe("plan");
  });

  it("offers a new one in an empty chat, but not in a lead chat or before the project has files", async () => {
    await empty();
    await act(async () => byText("New lead chat")[0].click());
    await act(async () => void (await vi.waitFor(() => expect(document.querySelector("#lead-chats")).not.toBeNull())));
    await empty({ maxChats: 3, started: 0, maxCredits: 20, creditsUsed: 0 });
    expect(byText("New lead chat")).toHaveLength(0);
    await empty();
    chat.files = [];
    await render();
    expect(byText("New lead chat")).toHaveLength(0);
  });

  it("opens the lead from a chat it started", async () => {
    chat.conversations = [{ _id: "c1", title: "Page", startedBy: "c2" }, { _id: "c2", title: "Shop" }];
    await render();
    const link = "Started by the lead chat “Shop”";
    await act(async () => void (await vi.waitFor(() => expect(byText(link)).toHaveLength(1))));
    await act(async () => byText(link)[0].click());
    expect(useChatStore.getState().selectedConversations).toEqual({ p1: "c2" });
  });
});

describe("starting from a task", () => {
  const pick = async (task: string) => {
    chat.task = task;
    await act(async () => useCommandPalette.getState().commands["start-from-task"]!());
    await act(async () => button("Pick")!.click());
    await act(async () => void (await new Promise((resolve) => requestAnimationFrame(resolve))));
  };

  it("puts the task in the box of a new chat, and sends nothing", async () => {
    chat.create.mockImplementationOnce(async () => {
      chat.conversations = [{ _id: "c2", title: "New conversation" }, { _id: "c1", title: "Chat" }];
      return "c2";
    });
    await type("for this chat");
    await pick("Work on this GitHub issue");
    expect(textarea().value).toBe("Work on this GitHub issue");
    expect(document.activeElement).toBe(textarea());
    expect(readChatDraft(DRAFT).text).toBe("for this chat");
    expect(toast.warning).not.toHaveBeenCalled();
    expect(post).not.toHaveBeenCalled();
  });

  it("uses the open chat when that is still empty, after what is typed", async () => {
    chat.messages = [];
    await render();
    chat.create.mockClear();
    await type("Do this first");
    await pick("Work on this GitHub issue");
    expect(chat.create).not.toHaveBeenCalled();
    expect(textarea().value).toBe("Do this first\nWork on this GitHub issue");
  });

  it("says when the task holds a key, which the chat refuses to send", async () => {
    chat.messages = [];
    await render();
    await pick(`Use ghp_${"a1".repeat(18)}`);
    expect(toast.warning).toHaveBeenCalledWith(expect.stringContaining("password or key"));
  });
});
