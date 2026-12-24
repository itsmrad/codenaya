import { useMutation, useQuery } from "convex/react";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";

/** Convex bindings for the bots page. Runs, stops and deletes go through routes: see `../requests.ts`. */

export const useBotsPage = () => useQuery(api.botViews.pageState);
/** Switched off, on a page the owner still has. The queries are one subscription, however many ask. */
export const useBotsOff = () => useBotsPage() === "off";
export const useBots = () => useQuery(api.botViews.list);
export const useBotRuns = (before?: number) => useQuery(api.botViews.runs, { before });
export const useRunningBotCount = () => useQuery(api.botViews.runningCount);

export const useCreateBot = () => useMutation(api.bots.create);
export const useUpdateBot = () => useMutation(api.bots.update);
export const useClearBotNotes = () => useMutation(api.bots.clearNotes);
export const useBotEvents = (botId: Id<"bots">) => useQuery(api.botEvents.view, { botId });
export const useRemoveBotHook = () => useMutation(api.botEvents.removeHook);
export const useCloseSuggestion = () => useMutation(api.bots.closeSuggestion);
export const useSetBotSchedule = () => useMutation(api.botSchedules.set);
