import type { ChosenAccount } from "@/features/sandbox-preview/server/chosen-account";
import { SandboxAccountError, assertStillConnected, openChosenAccount } from "@/features/sandbox-preview/server/chosen-account";
import { KILL_TIMEOUT_MS, getOwnedConnection, openConnection } from "@/features/sandbox-preview/server/connected-accounts";
import { parseProviderConfig } from "@/features/sandbox-preview/server/provider/config";
import { getProvider } from "@/features/sandbox-preview/server/provider/registry";
import {
  type ProviderId, type Sandbox, SandboxAccountBlockedError, SandboxConfigError, SandboxImageNotFoundError, SandboxNotFoundError,
  type SandboxProvider, SandboxRateLimitError,
} from "@/features/sandbox-preview/server/provider/types";
import { convex } from "@/lib/convex-client";
import { errorLabel } from "@/lib/convex-error";

import { api } from "../../../../convex/_generated/api";
import type { Doc, Id } from "../../../../convex/_generated/dataModel";
import { MACHINE_START_MS, type MachineCommand } from "../machine";
import { isAgentMachinesEnabled } from "./config";
import { countServers, openTerminal, readSignIn, setUpMachine, signOutMachine, stopAgent } from "./machine-commands";

/**
 * The life of an agent machine (ADR 0026); its rows are in convex/agentMachines.ts, which also checks
 * that the project is the caller's. Errors are logged by name only.
 */

/**
 * How long a machine runs after it was opened. The provider pauses it then by itself, so that it stops
 * costing money even when nothing of ours is left to do it.
 */
const AWAKE_MS = 10 * 60_000;
const CREATE_TIMEOUT_MS = 60_000;
const REQUEST_TIMEOUT_MS = 15_000;
/** A pause saves the machine's memory to disk first. */
const PAUSE_TIMEOUT_MS = 60_000;
const SWEEP_CONCURRENCY = 5;

/**
 * Not the previews' `userId` and `projectId`: by those a preview's boot kills a project's sandboxes,
 * the preview cap counts them and the build check runs the project's code in one.
 */
const MACHINE_TAG = "agentMachine";
const OWNER_TAG = "machineOwner";

type Machine = Doc<"agentMachines">;
export interface MachineCaller {
  internalKey: string;
  userId: string;
  projectId: string;
}

/** A machine that can't be opened now, for a reason the user can be told. */
export class MachineBusyError extends Error {
  name = "MachineBusyError";
}

const ownerOf = ({ internalKey, userId, projectId }: MachineCaller) => ({ internalKey, ownerId: userId, projectId });

/** Our own account that hosts machines: the first that can pause one, the previews' first choice before others. */
const ourProvider = (): SandboxProvider => {
  const { primary, fallbacks, configured } = parseProviderConfig();
  const provider = [...new Set<ProviderId>([primary, ...fallbacks, "e2b"])]
    .filter((id) => configured[id])
    .map((id) => getProvider(id))
    .find(({ pause, readMetadata, listEvery }) => pause && readMetadata && listEvery);
  if (!provider) throw new SandboxConfigError("No configured sandbox provider can pause a machine");
  return provider;
};

/** The account the machine is on, whatever is switched off. Null when its connection is gone, and with it all that ran there. */
const providerOf = async (internalKey: string, { provider, connectionId }: Machine): Promise<SandboxProvider | null> => {
  if (!connectionId) return getProvider(provider as ProviderId);
  const connection = await convex.query(api.sandboxConnections.getForCleanup, { internalKey, connectionId });
  return connection && openConnection(connection);
};

/** Wakes the machine. Null when the provider no longer has it. */
const wake = async (internalKey: string, machine: Machine): Promise<Sandbox | null> => {
  const provider = await providerOf(internalKey, machine);
  if (!provider || !machine.sandboxId) return null;
  try {
    // Before connecting, which alone wakes it.
    const tags = await provider.readMetadata!(machine.sandboxId, { requestTimeoutMs: REQUEST_TIMEOUT_MS });
    if (tags[MACHINE_TAG] !== machine._id || tags[OWNER_TAG] !== machine.ownerId) throw new Error("Not this user's machine");
    return await provider.connect(machine.sandboxId, { timeoutMs: AWAKE_MS, requestTimeoutMs: REQUEST_TIMEOUT_MS });
  } catch (error) {
    if (error instanceof SandboxNotFoundError) return null;
    throw error;
  }
};

/** The machine while it runs, without waking it or giving it more time. */
const inspect = async (internalKey: string, machine: Machine) => {
  const provider = await providerOf(internalKey, machine);
  if (!provider?.inspect || !machine.sandboxId) return null;
  try {
    return { provider, id: machine.sandboxId, sandbox: await provider.inspect(machine.sandboxId, { requestTimeoutMs: REQUEST_TIMEOUT_MS }) };
  } catch (error) {
    if (error instanceof SandboxNotFoundError) return null;
    throw error;
  }
};

/** Kills the machine and all else tagged as it, which finds one whose id was never saved. Throws unless all are gone. */
const killTagged = async (provider: SandboxProvider, machineId: Id<"agentMachines">, sandboxId?: string) => {
  const tagged = await provider.listEvery!({ [MACHINE_TAG]: machineId }, { requestTimeoutMs: KILL_TIMEOUT_MS });
  const ids = new Set([...tagged.map(({ id }) => id), ...(sandboxId ? [sandboxId] : [])]);
  await Promise.all([...ids].map(async (id) => {
    await provider.kill(id, { requestTimeoutMs: KILL_TIMEOUT_MS });
    // Its disk has the login, so a kill counts only once a read no longer finds it.
    const isLeft = await provider.readMetadata!(id, { requestTimeoutMs: REQUEST_TIMEOUT_MS }).then(() => true, (error: unknown) => {
      if (error instanceof SandboxNotFoundError) return false;
      throw error;
    });
    if (isLeft) throw new Error("The provider still has the machine after its kill");
  }));
};

/** Kills what `kill` does and drops the row when that proves the machine is gone. False: the sweep tries again. */
const dropMachine = async (internalKey: string, machineId: Id<"agentMachines">, kill: () => Promise<boolean>) => {
  const isDeleted = await kill().catch((error: unknown) => {
    console.warn("[agent-machine] Could not delete a machine; the sweep tries again", errorLabel(error));
    return false;
  });
  await convex.mutation(api.agentMachines.recordDelete, { internalKey, machineId, isDeleted });
  return isDeleted;
};

/** Deletes a machine that its row describes. */
const killMachine = (internalKey: string, machine: Machine) =>
  dropMachine(internalKey, machine._id, async () => {
    const provider = await providerOf(internalKey, machine);
    if (provider) await killTagged(provider, machine._id, machine.sandboxId);
    // Its sandbox may still be on the way: finding none proves nothing, and without the row nobody would look again.
    return machine.sandboxId !== undefined || Date.now() - machine._creationTime > MACHINE_START_MS;
  });

/** A create that the provider refused made nothing. After any other failure there may be a sandbox we never heard of. */
const isRefusal = (error: unknown) =>
  [SandboxConfigError, SandboxAccountBlockedError, SandboxImageNotFoundError, SandboxRateLimitError].some((refusal) => error instanceof refusal);

/** Only this user's, and only while they may use it: a connection can be removed or switched off. */
const assertUsable = async ({ userId }: MachineCaller, { provider, connectionId }: Machine) => {
  if (connectionId && !(await getOwnedConnection({ provider: provider as ProviderId, account: connectionId }, userId))) {
    throw new SandboxAccountError("account_removed");
  }
};

/**
 * A new machine, set up and saved. Any failure kills its sandbox: nobody signed in on it yet. The kill goes by the
 * sandbox we hold and not by the row, which can be out of use, or its project gone, before the sandbox is there.
 * `onChosen` learns of the user's own account before it is used, to explain a failure there.
 */
const createMachine = async (caller: MachineCaller, onChosen: (chosen: ChosenAccount) => void): Promise<Sandbox> => {
  const { internalKey, userId, projectId } = caller;
  const chosen = await openChosenAccount({ userId, projectId: projectId as Id<"projects"> });
  if (chosen) onChosen(chosen);
  const provider = chosen?.provider ?? ourProvider();
  const machineId = await convex.mutation(api.agentMachines.reserve, {
    ...ownerOf(caller), provider: provider.id, connectionId: chosen?.row._id,
  });
  let sandbox: Sandbox | undefined;
  try {
    sandbox = await provider.create({
      timeoutMs: AWAKE_MS,
      requestTimeoutMs: CREATE_TIMEOUT_MS,
      metadata: { [MACHINE_TAG]: machineId, [OWNER_TAG]: userId, machineProject: projectId },
      pauseOnTimeout: true,
      publicPorts: true,
    });
    if (chosen) await assertStillConnected(chosen);
    await setUpMachine(sandbox);
    await saveOpen(internalKey, machineId, sandbox);
    return sandbox;
  } catch (error) {
    await dropMachine(internalKey, machineId, async () => {
      await killTagged(provider, machineId, sandbox?.id);
      return sandbox !== undefined || isRefusal(error);
    }).catch((failure: unknown) => {
      // The row is still there, and comes due. What went wrong first is what the user is told.
      console.warn("[agent-machine] Could not record a failed start", errorLabel(failure));
    });
    throw error;
  }
};

/** Before any ticket: a machine that was deleted meanwhile must take no sign-in. */
const saveOpen = async (internalKey: string, machineId: Id<"agentMachines">, sandbox: Sandbox) => {
  if (!(await convex.mutation(api.agentMachines.recordOpen, { internalKey, machineId, sandboxId: sandbox.id }))) {
    throw new MachineBusyError("The machine is being deleted");
  }
};

/** Wakes the project's machine, or makes one, and opens its terminal to one connection from `origin`. */
export const openMachine = async (
  caller: MachineCaller,
  terminal: { origin: string; command: MachineCommand },
  onChosen: (chosen: ChosenAccount) => void,
) => {
  const { internalKey } = caller;
  const machine = await convex.query(api.agentMachines.find, ownerOf(caller));
  if (machine && !machine.sandboxId) throw new MachineBusyError("The machine is being made");
  if (machine) await assertUsable(caller, machine);

  let sandbox = machine && (await wake(internalKey, machine));
  if (machine && sandbox) {
    await setUpMachine(sandbox);
    // Whoever deleted it meanwhile knew its id, and kills it.
    await saveOpen(internalKey, machine._id, sandbox);
  } else {
    // Gone at the provider, and its sign-in with it.
    if (machine && !(await killMachine(internalKey, machine))) throw new MachineBusyError("The machine is being deleted");
    sandbox = await createMachine(caller, onChosen);
  }
  return openTerminal(sandbox, terminal);
};

/**
 * The user closed the terminal, or its program ended: asks Claude Code whether it is signed in, keeps the
 * answer, and pauses the machine. One that sleeps already isn't woken to ask.
 */
export const closeMachine = async (caller: MachineCaller) => {
  const { internalKey } = caller;
  const machine = await convex.query(api.agentMachines.find, ownerOf(caller));
  if (!machine) return { signedIn: false };
  const running = await inspect(internalKey, machine);
  if (!running) return { signedIn: machine.signedIn ?? false };
  const signedIn = await readSignIn(running.sandbox);
  if (signedIn !== null) await convex.mutation(api.agentMachines.recordSignIn, { internalKey, machineId: machine._id, signedIn });
  await pauseMachine(running);
  return { signedIn: signedIn ?? machine.signedIn ?? false };
};

type Running = NonNullable<Awaited<ReturnType<typeof inspect>>>;

/** One that can't be paused now pauses by itself when its time is up. */
const pauseMachine = async ({ provider, id, sandbox }: Running) => {
  try {
    await stopAgent(sandbox);
    await provider.pause!(id, { requestTimeoutMs: PAUSE_TIMEOUT_MS });
  } catch (error) {
    console.warn("[agent-machine] Could not pause a machine", errorLabel(error));
  }
};

/**
 * For `npm run check:claude-connectors`: whether a run leaves out the connectors of the user's Claude account.
 * It counts them let in, to know that there are any, and then kept out as in every run.
 */
export const checkConnectors = async (caller: MachineCaller) => {
  const { internalKey } = caller;
  const machine = await convex.query(api.agentMachines.find, ownerOf(caller));
  if (!machine) return null;
  await assertUsable(caller, machine);
  const sandbox = await wake(internalKey, machine);
  if (!sandbox) return null;
  try {
    await setUpMachine(sandbox);
    if (!(await readSignIn(sandbox))) return null;
    return { letIn: await countServers(sandbox, "connectors let in"), keptOut: await countServers(sandbox, "connectors kept out") };
  } finally {
    const running = await inspect(internalKey, machine);
    if (running) await pauseMachine(running);
  }
};

/** Ends the sign-in and keeps the machine. */
export const signOut = async (caller: MachineCaller) => {
  const { internalKey } = caller;
  const machine = await convex.query(api.agentMachines.find, ownerOf(caller));
  if (!machine) return;
  // Gone at the provider: its sign-in went with it.
  if (await wake(internalKey, machine).then((sandbox) => sandbox && signOutMachine(sandbox).then(() => true))) {
    const running = await inspect(internalKey, machine);
    if (running) await pauseMachine(running);
  }
  await convex.mutation(api.agentMachines.recordSignIn, { internalKey, machineId: machine._id, signedIn: false });
};

/** Deletes the machine and the sign-in on it. False when the kill has to be tried again. */
export const deleteMachine = async (caller: MachineCaller) => {
  const machine = await convex.mutation(api.agentMachines.beginDelete, ownerOf(caller));
  return !machine || killMachine(caller.internalKey, machine);
};

/** Deletes the machines that are due: unused, unfinished, or of a deleted project. All of them while the switch is off. */
export const sweepAgentMachines = async (internalKey: string) => {
  const due = await convex.query(api.agentMachines.listDue, { internalKey, all: !isAgentMachinesEnabled() });
  for (let i = 0; i < due.length; i += SWEEP_CONCURRENCY) {
    await Promise.all(due.slice(i, i + SWEEP_CONCURRENCY).map((machine) => killMachine(internalKey, machine)));
  }
};
