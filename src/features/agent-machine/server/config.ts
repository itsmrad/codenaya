/**
 * Whether users may have a machine that runs Claude Code (ADR 0026). Read per request.
 *
 * Off by default, and it stays off on the hosted site until Anthropic's approval is confirmed: its Agent
 * SDK docs ask for that before a product built on the SDK offers claude.ai login. Signing out and
 * deleting never depend on it, and while it is off the sweep deletes every machine.
 */
export const isAgentMachinesEnabled = () => process.env.AGENT_MACHINES === "true";
