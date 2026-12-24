// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Id } from "../../../../convex/_generated/dataModel";
import { TooltipProvider } from "@/components/ui/tooltip";
import { LOST_RUN_MESSAGE } from "../agent-steps";
import {
  EMPTY_DRAFT,
  addChatContext,
  chatDraftKey,
  readChatDraft,
  setFollowUp,
  updateChatDraft,
} from "../store/chat-drafts";
import { clearAllChatDrafts } from "../store/clear-chat-drafts";
import { STOP_GRACE_MS } from "../run-cancel";
import { useChatStore } from "../store/use-chat-store";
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
    conversations: [{ _id: "c1", title: "Chat" }] as { _id: string; title: string }[] | undefined,
    renders: 0,
    create: vi.fn(async () => "c1"),
    messagesReady: true,
    messagesFailed: false,
    activeRun: vi.fn<(projectId: string | null) => null>(() => null),
  };
});

const toast = vi.hoisted(() =>
  Object.assign(vi.fn(), { error: vi.fn(), warning: vi.fn(), info: vi.fn(), success: vi.fn(), dismiss: vi.fn() }),
);
vi.mock("sonner", () => ({ toast }));

vi.mock("./chat-message", () => {
  const Message = () => {
    chat.renders += 1;
    return null;
  };
  return { UserMessage: Message, AssistantMessage: Message };
});
vi.mock("../hooks/use-conversations", () => ({
  useConversation: () => chat.conversations?.[0],
  useConversations: () => chat.conversations,
  useCreateConversation: () => chat.create,
  useMessages: (id: string | null) => {
    if (id && chat.messagesFailed) throw new Error("messages query failed");
    return id && chat.messagesReady ? chat.messages : undefined;
  },
  useActiveRun: chat.activeRun,
  useLiveReply: (message: unknown) => message,
}));
vi.mock("convex/react", async (original) => ({
  ...(await original<typeof import("convex/react")>()),
  useQuery: () => undefined,
  useQueries: () => ({}),
  useMutation: () => vi.fn(),
}));
vi.mock("@/features/integrations/components/project-integrations-context", () => ({
  useProjectIntegrations: () => ({ openIntegrations: vi.fn() }),
}));
vi.mock("../hooks/use-checkpoints", () => ({
  useCheckpoints: () => [],
  useRestoreCheckpoint: () => vi.fn(),
  undoAction: vi.fn(),
}));
vi.mock("@/features/editor/hooks/use-editor", () => ({ useEditor: () => ({ openFile: vi.fn() }) }));
vi.mock("./agent-model-select", () => ({ AgentModelSelect: () => null }));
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
  chat.messagesReady = true;
  chat.messagesFailed = false;
  toast.mockClear();
  toast.error.mockClear();
  toast.warning.mockClear();
  toast.info.mockClear();
  useChatStore.setState({ queuedMessage: null, sendPending: false });
  for (const key of [DRAFT, NEW_DRAFT, chatDraftKey("p1", "c2")]) updateChatDraft(key, { ...EMPTY_DRAFT, followUp: undefined, unconfirmed: undefined });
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
  await render();
};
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
  const input = host.querySelector<HTMLInputElement>('input[aria-label="Upload files"]')!;
  await act(async () => {
    Object.defineProperty(input, "files", { value: [file], configurable: true });
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
};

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
    expect(post).not.toHaveBeenCalled();
    expect(readChatDraft(DRAFT).followUp).toMatchObject({ text: "add a footer", afterMessageId: "run" });
  });

  it("does not Send now a restored queue while messages are still loading", async () => {
    chat.messagesReady = false;
    await act(async () => {
      setFollowUp(DRAFT, { text: "Add a footer", afterMessageId: "run" as Id<"messages"> });
      const { followUp } = readChatDraft(DRAFT);
      updateChatDraft(DRAFT, { followUp: { ...followUp!, owner: "the page before the reload" } });
    });
    await render();
    await settle();
    expect([...host.querySelectorAll("button")].some((element) => element.textContent === "Send now")).toBe(false);
    expect(post).not.toHaveBeenCalled();
    expect(readChatDraft(DRAFT).followUp?.text).toBe("Add a footer");
    chat.messagesReady = true;
    chat.messages = [...history, { ...history[1], _id: "run", content: "Done.", status: "completed" }];
    await render();
    await settle();
    const sendNow = [...host.querySelectorAll("button")].find((element) => element.textContent === "Send now")!;
    await act(async () => sendNow.click());
    await settle();
    expect(post).toHaveBeenCalledTimes(1);
    expect((await sentBody()).message).toBe("Add a footer");
  });

  it("does not auto-send a follow-up while messages are still loading", async () => {
    chat.messagesReady = false;
    await act(async () => setFollowUp(DRAFT, { text: "Add a footer", afterMessageId: "run" as Id<"messages"> }));
    await render();
    await settle();
    expect(post).not.toHaveBeenCalled();
    expect(readChatDraft(DRAFT).followUp?.text).toBe("Add a footer");
    chat.messages = [...history, { ...history[1], _id: "run", content: "Done.", status: "completed" }];
    chat.messagesReady = true;
    await render();
    await settle();
    expect(post).toHaveBeenCalledTimes(1);
    expect((await sentBody()).message).toBe("Add a footer");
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
    expect(post).not.toHaveBeenCalled();
    expect(readChatDraft(DRAFT).followUp).toMatchObject({ text: "make it blue", afterMessageId: "run" });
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

  it("does not put back a queued message the user removed during a send", async () => {
    let release!: () => void;
    post.mockImplementation(
      () =>
        new Promise((resolve) => {
          release = () => resolve(json({ error: "no" }, { status: 500 }));
        }),
    );
    await act(async () => setFollowUp(DRAFT, { text: "Add a footer", afterMessageId: "run" as Id<"messages"> }));
    await type("make it blue");
    await pressEnter();
    await act(async () => button("Remove queued message")!.click());
    expect(readChatDraft(DRAFT).followUp).toBeUndefined();
    await act(async () => release());
    await settle();
    expect(readChatDraft(DRAFT).followUp).toBeUndefined();
    expect(textarea().value).toBe("make it blue");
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

  it("queues a follow-up while the previous send is still waiting", async () => {
    let release!: () => void;
    post.mockImplementation(
      () =>
        new Promise((resolve) => {
          release = () => resolve(json({ success: true }));
        }),
    );
    await type("make it blue");
    await pressEnter();
    await startRun();
    await type("why is it slow?");
    await pressEnter();
    await settle();
    expect(readChatDraft(DRAFT).followUp?.text).toBe("why is it slow?");
    expect(textarea().value).toBe("");
    await act(async () => release());
    await settle();
  });

  it("queues a message during a run that has been quiet for 11 minutes, and leaves Stop in place", async () => {
    await startRun(Date.now() - 11 * 60_000);
    await type("add a footer");
    await pressEnter();
    await settle();
    // Any send would cancel the run.
    expect(post).not.toHaveBeenCalled();
    expect(readChatDraft(DRAFT).followUp).toMatchObject({ text: "add a footer", afterMessageId: "run" });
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

  it("does not queue a follow-up on the pending new chat while a run is going", async () => {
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
    expect(readChatDraft(NEW_DRAFT).followUp).toBeUndefined();
    expect(readChatDraft(DRAFT).followUp).toBeUndefined();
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

  it("does not write a failed follow-up back after sign-out cleared the drafts", async () => {
    await startRun();
    await type("why is it slow?");
    await pressEnter();
    await settle();
    let release!: () => void;
    post.mockImplementation(
      () =>
        new Promise((resolve) => {
          release = () => resolve(json({ error: "no" }, { status: 500 }));
        }),
    );
    chat.messages = chat.messages.map((message) => (message._id === "run" ? { ...message, status: "completed", content: "Done." } : message));
    await render();
    await settle();
    await act(async () => clearAllChatDrafts());
    await act(async () => release());
    await settle();
    expect(readChatDraft(DRAFT).text).toBe("");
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
    const input = host.querySelector<HTMLInputElement>('input[aria-label="Upload files"]')!;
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

  it("queues with the mode picked now, and sends when the run ends", async () => {
    await startRun();
    await act(async () => host.querySelector<HTMLButtonElement>('[role=radio][aria-label="Ask / Plan"]')!.click());
    await type("why is it slow?");
    expect(button("Queue message")!.disabled).toBe(false);
    await pressEnter();
    await settle();
    expect(post).not.toHaveBeenCalled();
    expect(readChatDraft(DRAFT).followUp).toMatchObject({ text: "why is it slow?", mode: "plan" });

    chat.messages = chat.messages.map((message) => (message._id === "run" ? { ...message, status: "completed", content: "Done." } : message));
    await render();
    await settle();
    expect(post).toHaveBeenCalledTimes(1);
    expect(await sentBody()).toMatchObject({ message: "why is it slow?", mode: "plan" });
    expect(readChatDraft(DRAFT).followUp).toBeUndefined();
  });

  it("holds a follow-up from before a reload until the user sends it", async () => {
    chat.messages = [...history, { ...history[1], _id: "run", content: "Done.", status: "completed" }];
    await act(async () => {
      setFollowUp(DRAFT, { text: "Add a footer", afterMessageId: "run" as Id<"messages"> });
      const { followUp } = readChatDraft(DRAFT);
      updateChatDraft(DRAFT, { followUp: { ...followUp!, owner: "the page before the reload" } });
    });
    await render();
    await settle();
    expect(post).not.toHaveBeenCalled();
    const sendNow = [...host.querySelectorAll("button")].find((element) => element.textContent === "Send now")!;
    await act(async () => sendNow.click());
    await settle();
    expect(post).toHaveBeenCalledTimes(1);
    expect((await sentBody()).message).toBe("Add a footer");
  });

  it("hands a queued message back when the lost-run sweep ends the run", async () => {
    await startRun();
    await type("why is it slow?");
    await pressEnter();
    await settle();
    expect(readChatDraft(DRAFT).followUp?.text).toBe("why is it slow?");
    chat.messages = chat.messages.map((message) =>
      message._id === "run" ? { ...message, status: "completed", content: LOST_RUN_MESSAGE } : message,
    );
    await render();
    await settle();
    expect(post).not.toHaveBeenCalled();
    expect(readChatDraft(DRAFT).followUp).toBeUndefined();
    expect(textarea().value).toBe("why is it slow?");
    expect(toast.info).toHaveBeenCalled();
  });

  it("hands a queued message back when the run is stopped", async () => {
    await startRun();
    await type("why is it slow?");
    await pressEnter();
    await settle();
    expect(readChatDraft(DRAFT).followUp?.text).toBe("why is it slow?");
    chat.messages = chat.messages.map((message) =>
      message._id === "run" ? { ...message, status: "cancelled", content: "" } : message,
    );
    await render();
    await settle();
    expect(post).not.toHaveBeenCalled();
    expect(readChatDraft(DRAFT).followUp).toBeUndefined();
    expect(textarea().value).toBe("why is it slow?");
    expect(toast.info).toHaveBeenCalled();
  });

  it("drops attached images when starting a new conversation, and says so", async () => {
    chat.create.mockImplementationOnce(async () => {
      chat.conversations = [
        { _id: "c2", title: "New conversation" },
        { _id: "c1", title: "Chat" },
      ];
      return "c2";
    });
    const file = new File([new Uint8Array([137, 80, 78, 71])], "shot.png", { type: "image/png" });
    const input = host.querySelector<HTMLInputElement>('input[aria-label="Upload files"]')!;
    await act(async () => {
      Object.defineProperty(input, "files", { value: [file] });
      input.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(host.querySelector("[data-testid=composer-attachments]")).toBeTruthy();
    await act(async () => button("New conversation")!.click());
    await settle();
    expect(host.querySelector("[data-testid=composer-attachments]")).toBeNull();
    expect(toast.info.mock.calls.some(([message]) => String(message).toLowerCase().includes("image"))).toBe(true);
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
