import type { Agent, Message, StateData } from "@inngest/agent-kit";

const UNKNOWN_TOOL_ERROR = "Error: There is no tool named";

/** Whether a tool result is `refuseUnknownTools`' answer: the call never ran, so it changed nothing. */
export const isUnknownToolResult = (content: unknown) => {
  const data = (content as { data?: unknown } | null)?.data;
  return typeof data === "string" && data.startsWith(UNKNOWN_TOOL_ERROR);
};

/**
 * AgentKit throws on a call to a tool the agent doesn't have, and Inngest then
 * replays the same saved reply until the run fails. This answers the call with
 * an error instead, so the model can go on. The tool list the model gets is
 * unchanged, and nothing here is a step, so every replay answers the same.
 */
export const refuseUnknownTools = <T extends StateData>(agent: Agent<T>): Agent<T> => {
  const { tools } = agent;
  const known = tools.get.bind(tools);
  tools.get = (name) => known(name) ?? {
    name,
    handler: () => `${UNKNOWN_TOOL_ERROR} "${name}" in this run, so nothing was done. Your tools: ${[...tools.keys()].join(", ")}.`,
  };
  return agent;
};

/**
 * Providers reject a history with other characters in a tool name, so a call
 * like "functions.readFiles" would fail the next turn. The prefix keeps a
 * renamed call unknown: it never becomes a call to a real tool.
 */
export const renameInvalidCalls = (output: Message[]) => {
  for (const message of output) {
    if (message.type !== "tool_call") continue;
    for (const call of message.tools) {
      if (!/^[\w-]+$/.test(call.name)) call.name = `unknown_${call.name.replace(/[^\w-]/g, "_")}`.slice(0, 64);
    }
  }
};
