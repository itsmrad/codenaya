"use client";

import { useNow } from "@/hooks/use-now";

import type { Id } from "../../../../convex/_generated/dataModel";
import { useAgentTasks } from "../hooks/use-agent-tasks";
import { useConversations, useLiveReply, useMessages } from "../hooks/use-conversations";
import { closeHelper } from "../hooks/use-open-helper";
import { useChatStore } from "../store/use-chat-store";
import { swarmElapsed, swarmHeader, swarmSoloReason } from "../swarm-status";
import { HelperLine, HelperList } from "./helper-list";

/** The parent run's own state, as a line of the board. */
const RUN_STATUS = { processing: "running", completed: "done", cancelled: "cancelled" } as const;

/**
 * The agent board workspace mode (#525): who works on the latest swarm run in
 * the project's latest conversation. A line opens its window in the chat beside it.
 */
export const ProjectSwarmBoard = ({ projectId, onShowChat }: {
  projectId: Id<"projects">;
  /** Brings the chat into view where it is closed or a tab of its own. */
  onShowChat: () => void;
}) => {
  const conversations = useConversations(projectId);
  const messages = useMessages(conversations?.[0]?._id ?? null);
  const saved = messages?.findLast((message) => message.role === "assistant" && message.mode === "swarm");
  const run = useLiveReply(saved) ?? saved;
  const tasks = useAgentTasks(run?._id ?? null);
  const selectConversation = useChatStore((state) => state.selectConversation);
  const status = run?.status ?? "completed";
  const live = run !== undefined && status === "processing";
  const now = useNow(live);
  const loading = conversations === undefined || (conversations.length > 0 && messages === undefined);
  const endedAt = !run || live ? now : run.completedAt ?? Math.max(run._creationTime, ...(tasks ?? []).map((task) => task.endedAt ?? task.updatedAt));
  const showChat = () => {
    // The run can be in another chat than the open one.
    if (run) selectConversation(projectId, run.conversationId);
    onShowChat();
  };
  return (
    <section aria-label="Agent board" className="h-full overflow-y-auto bg-background p-5">
      {run ? (
        <div className="mx-auto max-w-2xl space-y-3">
          <h2 className="text-[13px]/5 text-muted-foreground">
            {tasks && swarmHeader(tasks, run._creationTime, endedAt, swarmSoloReason(run.steps ?? [], live), run.steps ?? [])}
          </h2>
          <div className="overflow-hidden rounded-lg border bg-card">
            <HelperLine title="Orchestrator" status={RUN_STATUS[status]} elapsed={swarmElapsed(run._creationTime, endedAt)} onOpen={() => { closeHelper(); showChat(); }} />
          </div>
          {tasks && <HelperList message={run} tasks={tasks} onOpen={showChat} showWorkers />}
        </div>
      ) : (
        !loading && (
          <p className="p-6 text-center text-sm text-muted-foreground">
            No agent tasks yet. Send a message in Swarm mode and its workers show up here.
          </p>
        )
      )}
    </section>
  );
};
