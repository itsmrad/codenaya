import { z } from "zod";

import { MACHINE_COMMANDS, type MachineCommand } from "./machine";

/** What the browser asks of /api/agent-machine, and what it gets. */

const projectId = z.string().min(1).max(100);
export const machineRequest = z.discriminatedUnion("action", [
  z.object({ action: z.literal("open"), projectId, command: z.enum(MACHINE_COMMANDS) }),
  z.object({ action: z.enum(["close", "sign-out", "delete"]), projectId }),
]);

interface MachineAnswers {
  /** Where the terminal is, and the ticket for one connection to it within a minute. */
  open: { url: string; ticket: string };
  close: { signedIn: boolean };
  "sign-out": object;
  /** Not deleted yet: the machine is out of use, and the sweep tries again. */
  delete: { deleted: boolean };
}

/** Throws with a text for the user. */
export const askMachine = async <A extends keyof MachineAnswers>(body: { action: A; projectId: string; command?: MachineCommand }): Promise<MachineAnswers[A]> => {
  const response = await fetch("/api/agent-machine", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  }).catch(() => null);
  const answer = (await response?.json().catch(() => null)) as (MachineAnswers[A] & { error?: string }) | null | undefined;
  if (!response?.ok || !answer) throw new Error(answer?.error ?? "We couldn't reach Codenaya. Try again.");
  return answer;
};
