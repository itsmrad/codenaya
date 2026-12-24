import { useMutation, useQuery } from "convex/react";
import ky, { HTTPError } from "ky";

import { api } from "../../../../convex/_generated/api";

/** The signed-in user's connected Slack account: null without one, undefined while loading. */
export const useSlackLink = () => useQuery(api.chatApps.get);

export const useUpdateSlackLink = () => useMutation(api.chatApps.update);

export const useDisconnectSlack = () => useMutation(api.chatApps.disconnect);

/** A new one-time code. It is stored as a hash, so this is the only time it can be shown. */
export const createSlackCode = async () => (await ky.post("/api/chat-apps/slack/code").json<{ code: string }>()).code;

export const slackCodeError = (error: unknown) =>
  error instanceof HTTPError && error.response.status === 429
    ? "You created several codes in a short time. Wait a few minutes and try again."
    : "Couldn't create a code. Try again.";
