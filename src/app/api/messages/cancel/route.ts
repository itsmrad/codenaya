import { z } from "zod";
import { NextResponse } from "next/server";
import { requireUserId } from "@/features/auth/server/require-user-id";
import { parseJsonBody } from "@/lib/parse-json-body";

import { convex } from "@/lib/convex-client";
import { dispatchCancelMessage, markMessageCancelled } from "@/lib/message-processor";
import { startAfterStop } from "@/features/bots/server/stop-bot-runs";
import { requireOwnedProject } from "@/features/projects/server/require-owned-project";

import { api } from "../../../../../convex/_generated/api";
import type { Id } from "../../../../../convex/_generated/dataModel";

// Convex calls and the cancel event's retries. The client waits a little longer: CANCEL_TIMEOUT_MS.
export const maxDuration = 60;

const requestSchema = z.object({
  projectId: z.string(),
  undo: z.boolean().optional(),
  messageId: z.string().optional(),
  // What stopped the run, for diagnosing unintended cancels (#608).
  source: z.enum(["esc", "button"]).optional(),
});

export async function POST(request: Request) {
  const { userId, unauthorized } = await requireUserId();

  if (unauthorized) {
    return unauthorized;
  }
  
  const { data, invalid } = await parseJsonBody(request, requestSchema);

  if (invalid) {
    return invalid;
  }

  const { projectId, source, undo, messageId } = data;

  const internalKey = process.env.CODENAYA_CONVEX_INTERNAL_KEY;

  if (!internalKey) {
    return NextResponse.json(
      { error: "Internal key not configured" },
      { status: 500 }
    );
  }

  const { found: project, notFound } = await requireOwnedProject({
    internalKey,
    userId,
    projectId,
  });

  if (notFound) {
    return notFound;
  }

  // Find all processing messages in this project
  const processingMessages = await convex.query(
    api.system.getProcessingMessages,
    {
      internalKey,
      projectId: project._id,
    }
  );

  console.info("Run cancel requested", {
    projectId: project._id,
    source: source ?? "unknown",
    messageIds: processingMessages.map((msg) => msg._id),
  });

  // The run may have ended a moment before this Stop: then it stops what would start next (ADR 0020).
  // An answer beside it doesn't do that when it is stopped (ADR 0023).
  if (processingMessages.every(({ aside }) => aside)) {
    await convex.mutation(api.messageQueue.pause, { internalKey, projectId: project._id });
  }

  if (processingMessages.length === 0) {
    return NextResponse.json({ success: true, cancelled: false });
  }

  // An undo targets the displayed run, never a newer run that raced the click.
  const undoMessage = undo ? processingMessages.find((msg) => msg._id === messageId) : undefined;
  if (undo && !undoMessage) {
    return NextResponse.json({ error: "The run is no longer processing" }, { status: 409 });
  }

  // Cancel all processing messages
  const cancelledIds = processingMessages.map((msg) => msg._id);
  await Promise.all(
    cancelledIds.map((messageId) => markMessageCancelled({ internalKey, messageId }))
  );

  // Restore before the cancel events: the composer is unlocked by now, so a new
  // run could start while a slow backend answers, and block the restore.
  let undoCheckpointId: Id<"checkpoints"> | null = null;
  try {
    if (undoMessage) {
      undoCheckpointId = await convex.mutation(api.checkpoints.restoreStoppedRun, {
        internalKey,
        ownerId: userId,
        messageId: undoMessage._id,
      });
    }
  } finally {
    await Promise.all(cancelledIds.map((messageId) => dispatchCancelMessage({ messageId })));
  }
  // After a bot's run: what waited for it. After a person's own the queue is paused.
  await startAfterStop({ internalKey, projectId: project._id });

  return NextResponse.json({
    undoCheckpointId,
    success: true,
    cancelled: true,
    messageIds: cancelledIds,
  });
};
