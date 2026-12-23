import type { Agent, Message, StateData } from "@inngest/agent-kit";

const UNKNOWN_TOOL_ERROR = "Error: There is no tool named";

/** An admitted MCP tool vanished on replay; Inngest should retry, not treat it as unknown. */
export class AdmittedMcpUnavailableError extends Error {}

/** Whether a tool result is `refuseUnknownTools`' answer: the call never ran, so it changed nothing. */
export const isUnknownToolResult = (content: unknown) => {
  const data = (content as { data?: unknown } | null)?.data;
  return typeof data === "string" && data.startsWith(UNKNOWN_TOOL_ERROR);
};

/**
 * AgentKit throws on a call to a tool the agent doesn't have, and Inngest then
 * replays the same saved reply until the run fails. This answers the call with
 * an error instead, so the model can go on. The tool list the model gets is
 * unchanged. Admitted MCP names come from the run's durable snapshot.
 */
export const refuseUnknownTools = <T extends StateData>(agent: Agent<T>, admittedMcpNames: readonly string[] = []): Agent<T> => {
  const { tools } = agent;
  const known = tools.get.bind(tools);
  tools.get = (name) => known(name) ?? {
    name,
    handler: () => {
      // An admitted call may already have run on an earlier replay.
      if (admittedMcpNames.includes(name)) throw new AdmittedMcpUnavailableError(`Admitted MCP tool "${name}" is unavailable; retry discovery.`);
      return `${UNKNOWN_TOOL_ERROR} "${name}" in this run, so nothing was done. Your tools: ${[...tools.keys()].join(", ")}.`;
    },
  };
  return agent;
};

/**
 * Providers reject a history with other characters in a tool name, so a call
 * like "functions.readFiles" would fail the next turn. The prefix keeps a
 * renamed call recognizable; checking reserved names keeps it unknown.
 */
export const renameInvalidCalls = (output: Message[], reservedNames: Iterable<string>) => {
  const reserved = new Set(reservedNames);
  for (const message of output) {
    if (message.type !== "tool_call") continue;
    for (const call of message.tools) {
      if (reserved.has(call.name) || /^[\w-]{1,64}$/.test(call.name)) continue;
      const base = `unknown_${call.name.replace(/[^\w-]/g, "_")}`.slice(0, 64);
      let name = base;
      for (let index = 1; reserved.has(name); index += 1) {
        const suffix = `_${index}`;
        name = base.slice(0, 64 - suffix.length) + suffix;
      }
      call.name = name;
    }
  }
};
