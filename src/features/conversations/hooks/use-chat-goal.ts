import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";

export type ChatGoal = NonNullable<FunctionReturnType<typeof api.chatGoals.latest>>;

/** The conversation's newest goal, also after it ended; null when it never had one. */
export const useChatGoal = (conversationId: Id<"conversations"> | null) =>
  useQuery(api.chatGoals.latest, conversationId ? { conversationId } : "skip");

export const useStopGoal = () => useMutation(api.chatGoals.stop);
