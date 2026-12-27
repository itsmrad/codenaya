import { inngest } from "@/inngest/client";

/** Wakes a swarm's main agent (ADR 0027). It says only that there is something to read: what it is lies in Convex. */
export const SWARM_NEWS_EVENT = "swarm/news";

/** Never throws: news without an event is found when the wait ends by itself. */
export const wakeSwarm = async (messageId: string) => {
  try {
    await inngest.send({ name: SWARM_NEWS_EVENT, data: { messageId } });
  } catch (error) {
    console.error("[swarm] could not wake the main agent", error);
  }
};
