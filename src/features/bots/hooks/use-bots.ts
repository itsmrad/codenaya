import { useMutation, useQuery } from "convex/react";

import { api } from "../../../../convex/_generated/api";

/** Convex bindings for the bots page. Runs, stops and deletes go through routes: see `../requests.ts`. */

export const useBotsEnabled = () => useQuery(api.botViews.enabled);
export const useBots = () => useQuery(api.botViews.list);
export const useBotRuns = (before?: number) => useQuery(api.botViews.runs, { before });
export const useRunningBotCount = () => useQuery(api.botViews.runningCount);

export const useCreateBot = () => useMutation(api.bots.create);
export const useUpdateBot = () => useMutation(api.bots.update);
export const useSetBotSchedule = () => useMutation(api.botSchedules.set);
