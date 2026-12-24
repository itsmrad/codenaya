import { sendMessage } from "@/features/conversations/server/send-message";
import { detectCredential } from "@/features/integrations/credential-guard";
import { convex } from "@/lib/convex-client";
import { errorLabel } from "@/lib/convex-error";
import { MAX_PROMPT_LENGTH } from "@/lib/prompt-limit";
import { SLACK_COMMAND_RATE_LIMIT, SLACK_CONNECT_RATE_LIMIT, checkRateLimit } from "@/lib/rate-limit";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { escapeSlack, isSlackResponseUrl, postToSlack, slackLink, unescapeSlack } from "../slack";
import { connectCodeHash, sha256 } from "./slack-app";

/** What Slack shows at once, and what is left to do after that: Slack waits three seconds. */
interface CommandAnswer {
  text: string;
  work?: () => Promise<void>;
}

const HELP = [
  "Ask for a change in your Codenaya project, and the answer comes back here.",
  "`/codenaya make the header sticky` starts the work in a new chat.",
  "`/codenaya connect CODE` connects your account. You get the code in Codenaya.",
].join("\n");
const TOO_MANY = "That's a lot of commands in a short time. Wait a few minutes and try again.";

/** Runs a slash command whose signature was checked. */
export async function runSlackCommand({ internalKey, form, appUrl }: {
  internalKey: string;
  form: URLSearchParams;
  appUrl: string;
}): Promise<CommandAnswer> {
  const field = (name: string) => form.get(name) ?? "";
  const [teamId, slackUserId, responseUrl, triggerId] = ["team_id", "user_id", "response_url", "trigger_id"].map(field);
  if (!teamId || !slackUserId || !triggerId || !isSlackResponseUrl(responseUrl)) {
    return { text: "Slack sent an incomplete command. Try again." };
  }
  const settings = slackLink(`${appUrl}/settings/integrations`, "Codenaya's settings");
  const text = unescapeSlack(field("text")).trim();
  if (!text || /^help$/i.test(text)) return { text: `${HELP}\nSee ${settings}.` };

  const person = `${teamId}:${slackUserId}`;
  const [, code] = /^connect(?:\s+(\S+))?$/i.exec(text) ?? [];
  if (code || /^connect$/i.test(text)) {
    if (!checkRateLimit(person, SLACK_CONNECT_RATE_LIMIT).allowed) return { text: TOO_MANY };
    const connected = code !== undefined && (await convex.mutation(api.chatApps.connect, {
      internalKey, codeHash: connectCodeHash(code), teamId, slackUserId,
      teamName: field("team_domain"), slackUserName: field("user_name"),
    }));
    return {
      text: connected
        ? `Connected. Now choose the project for your requests in ${settings}.`
        : `This code is wrong or too old. Create a new one in ${settings}.`,
    };
  }

  if (!checkRateLimit(person, SLACK_COMMAND_RATE_LIMIT).allowed) return { text: TOO_MANY };
  // The send checks this too. Here it comes before anything is stored.
  if (detectCredential(text).detected) {
    return { text: "That looks like it has a key or password in it, so nothing was started. Add secrets in your project in Codenaya, never in Slack." };
  }
  if (text.length > MAX_PROMPT_LENGTH) return { text: "That request is too long. Make it shorter and try again." };

  const claim = await convex.mutation(api.chatApps.claim, {
    internalKey, teamId, slackUserId, responseUrl, appUrl, requestHash: sha256(triggerId),
  });
  switch (claim.state) {
    case "unlinked":
      return { text: `Your Slack account isn't connected to Codenaya. Create a code in ${settings}, then type \`/codenaya connect CODE\` here.` };
    case "repeated":
      return { text: "This request is already in Codenaya." };
    case "no_project":
      return { text: `Choose the project for your requests in ${settings} first. Nothing was started.` };
    case "limit":
      return { text: `You reached your limit of ${claim.dailyLimit} ${claim.dailyLimit === 1 ? "request" : "requests"} from Slack for today. It starts again at midnight UTC. You can change it in ${settings}.` };
  }
  const { projectName, projectUrl, ...send } = claim;
  return {
    text: `Got it. This goes to ${escapeSlack(projectName)}. The answer comes here if it is ready within 30 minutes. After that you find it only in Codenaya, where the agent also asks if it needs your approval. ${slackLink(projectUrl, "Open the project")}`,
    work: () => startRequest({ internalKey, responseUrl, projectUrl, message: text, ...send }),
  };
}

/** Sends the request like the person's own message. The end of its run answers in Slack (`answerChatApp`). */
async function startRequest({ responseUrl, projectUrl, ...send }: {
  internalKey: string;
  userId: string;
  conversationId: Id<"conversations">;
  message: string;
  model?: { keyId?: string; modelId: string };
  responseUrl: string;
  projectUrl: string;
}) {
  let reason = "Something went wrong, so this wasn't started. Try again.";
  try {
    const response = await sendMessage(send);
    const { queued, error } = (await response.json()) as { queued?: boolean; error?: string };
    if (response.ok) {
      if (queued) await postToSlack(responseUrl, "Another run is still working in this project. Yours starts after it.");
      return;
    }
    if (error) reason = `This wasn't started. ${error}`;
  } catch (error) {
    console.error("[chat-apps] a request from Slack failed to start", errorLabel(error));
  }
  const { internalKey, conversationId } = send;
  if (await convex.mutation(api.chatApps.giveBack, { internalKey, conversationId })) {
    await postToSlack(responseUrl, `${escapeSlack(reason)} ${slackLink(projectUrl, "Open the project")}`);
  }
}
