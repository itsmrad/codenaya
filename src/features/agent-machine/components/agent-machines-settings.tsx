"use client";

import { useRef, useState } from "react";
import { useQuery } from "convex/react";
import { formatDistanceToNow } from "date-fns";
import dynamic from "next/dynamic";
import { toast } from "sonner";

import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button, buttonVariants } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useProjects } from "@/features/projects/hooks/use-projects";
import {
  SettingsFacts, SettingsListItem, SettingsLoading, SettingsRow, SettingsRows, SettingsSection, SettingsStatus,
} from "@/features/settings/components/settings-section";

import { api } from "../../../../convex/_generated/api";
import { CLOSE_ENDED, CLOSE_REPLACED, MAX_AGENT_MACHINES, type MachineCommand } from "../machine";
import { askMachine } from "../machine-request";

const MachineTerminal = dynamic(() => import("./machine-terminal").then((mod) => mod.MachineTerminal), { ssr: false });

interface Target {
  projectId: string;
  projectName: string;
}
interface Session extends Target {
  command: MachineCommand;
  terminal?: { url: string; ticket: string };
  /** Its program ended, and we ask whether that was a sign-in. */
  isChecking?: boolean;
  problem?: string;
  /** Its machine is another tab's now, so closing here must not pause it. */
  isElsewhere?: boolean;
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : "Something went wrong. Try again.");

/** The user's agent machines, and the terminal to sign in on one (ADR 0026). */
export const AgentMachinesSettings = () => {
  const machines = useQuery(api.agentMachines.list);
  const projects = useProjects();
  const [picked, setPicked] = useState("");
  const [session, setSession] = useState<Session>();
  /** The start under way or shown; an answer to an older one is dropped. */
  const startRef = useRef(0);
  const [toDelete, setToDelete] = useState<Target>();
  const [busy, setBusy] = useState<string>();

  const start = async (target: Target, command: MachineCommand) => {
    const id = ++startRef.current;
    const mine = { projectId: target.projectId, projectName: target.projectName, command };
    setSession(mine);
    try {
      const terminal = await askMachine({ action: "open", projectId: target.projectId, command });
      if (startRef.current === id) setSession({ ...mine, terminal });
      // Closed meanwhile: nobody needs it awake.
      else if (startRef.current === id + 1) await askMachine({ action: "close", projectId: target.projectId });
    } catch (error) {
      if (startRef.current === id) setSession({ ...mine, problem: messageOf(error) });
    }
  };

  const onTerminalClosed = async (ended: Session, code: number) => {
    const id = startRef.current;
    if (code !== CLOSE_ENDED) {
      const isElsewhere = code === CLOSE_REPLACED;
      setSession({
        ...ended, terminal: undefined, isElsewhere,
        problem: isElsewhere ? "This terminal is open in another tab now." : "The connection to the machine was lost.",
      });
      return;
    }
    setSession({ ...ended, terminal: undefined, isChecking: true });
    try {
      const { signedIn } = await askMachine({ action: "close", projectId: ended.projectId });
      if (startRef.current !== id) return;
      if (!signedIn) return setSession({ ...ended, terminal: undefined, problem: "Claude Code ended, and you aren't signed in yet." });
      setSession(undefined);
      toast.success(`Signed in on the machine for ${ended.projectName}`);
    } catch (error) {
      if (startRef.current === id) setSession({ ...ended, terminal: undefined, problem: messageOf(error) });
    }
  };

  const closeDialog = () => {
    startRef.current++;
    setSession(undefined);
    // Learns whether the user signed in, and pauses the machine. If this fails it pauses by itself.
    if (session?.terminal && !session.isElsewhere) askMachine({ action: "close", projectId: session.projectId }).catch(() => {});
  };

  const act = async (projectId: string, work: () => Promise<void>) => {
    setBusy(projectId);
    try {
      await work();
    } catch (error) {
      toast.error(messageOf(error));
    } finally {
      setBusy(undefined);
    }
  };
  const signOut = (projectId: string) => act(projectId, async () => {
    await askMachine({ action: "sign-out", projectId });
    toast.success("Signed out");
  });
  const deleteMachine = ({ projectId }: Target) => act(projectId, async () => {
    const { deleted } = await askMachine({ action: "delete", projectId });
    if (deleted) toast.success("Machine deleted");
    else toast.message("The machine is out of use. We're still deleting it.");
    setToDelete(undefined);
  });

  const free = projects?.filter(({ _id }) => !machines?.some(({ projectId }) => projectId === _id)) ?? [];
  const pickedProject = free.find(({ _id }) => _id === picked);

  return (
    <SettingsSection
      title="Agent machines"
      description="A private cloud machine for one of your projects that runs Claude Code. You sign in there with your own Claude account, and Anthropic counts what you use on your plan."
    >
      <div className="max-w-prose space-y-2 text-sm text-pretty text-muted-foreground">
        <p>For now you can set one up and sign in. Chats don&apos;t use it yet.</p>
        <p>
          Your sign-in is kept only on that machine&apos;s disk. We save whether you are signed in, never the sign-in itself. The
          machine runs in our cloud account, or in yours if you connected one, so whoever runs that account could technically reach
          its disk. Signing out or deleting the machine removes it.
        </p>
        <p>Claude Code is made by Anthropic. Codenaya isn&apos;t affiliated with Anthropic.</p>
      </div>

      {machines === undefined ? (
        <SettingsLoading>Loading machines...</SettingsLoading>
      ) : machines.length > 0 && (
        <SettingsRows label="Your agent machines">
          {machines.map((machine) => {
            const { projectId, projectName, signedIn, checkedAt, lastUsedAt, deleteAt } = machine;
            const isBusy = busy === projectId;
            return (
              <SettingsListItem key={projectId} label={projectName}>
                <SettingsRow
                  label={(
                    <span className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
                      <span className="max-w-full truncate">{projectName}</span>
                      <SettingsStatus state={signedIn ? "done" : "waiting"}>{signedIn ? "Signed in" : "Not signed in"}</SettingsStatus>
                    </span>
                  )}
                  help={(
                    <SettingsFacts>
                      <span>Used {formatDistanceToNow(lastUsedAt, { addSuffix: true })}</span>
                      {checkedAt !== undefined && <span>Sign-in checked {formatDistanceToNow(checkedAt, { addSuffix: true })}</span>}
                      <span>Deleted {formatDistanceToNow(deleteAt, { addSuffix: true })} if you don&apos;t use it</span>
                    </SettingsFacts>
                  )}
                >
                  <div className="flex flex-wrap gap-2 max-sm:**:data-[slot=button]:min-h-11">
                    {signedIn ? (
                      <Button type="button" size="sm" variant="outline" disabled={isBusy} onClick={() => signOut(projectId)}>Sign out</Button>
                    ) : (
                      <>
                        <Button type="button" size="sm" disabled={isBusy} onClick={() => start(machine, "login")}>Sign in</Button>
                        <Button type="button" size="sm" variant="outline" disabled={isBusy} onClick={() => start(machine, "other")}>Other ways to sign in</Button>
                      </>
                    )}
                    <Button type="button" size="sm" variant="ghost" disabled={isBusy} aria-label={`Delete the machine for ${projectName}`} onClick={() => setToDelete(machine)}>
                      Delete
                    </Button>
                  </div>
                </SettingsRow>
              </SettingsListItem>
            );
          })}
        </SettingsRows>
      )}

      {machines && (machines.length >= MAX_AGENT_MACHINES ? (
        <p className="text-sm text-muted-foreground">You can have {MAX_AGENT_MACHINES} machines. Delete one to make another.</p>
      ) : (
        <div className="flex flex-wrap gap-2 max-sm:**:data-[slot=button]:min-h-11">
          <Select value={pickedProject ? picked : ""} onValueChange={setPicked} disabled={free.length === 0}>
            <SelectTrigger aria-label="Project for a new machine" className="w-64 max-w-full max-sm:h-11! max-sm:w-full">
              <SelectValue placeholder={projects && free.length === 0 ? "No project without a machine" : "Choose a project"} />
            </SelectTrigger>
            <SelectContent>
              {free.map(({ _id, name }) => <SelectItem key={_id} value={_id}>{name}</SelectItem>)}
            </SelectContent>
          </Select>
          <Button
            type="button"
            disabled={!pickedProject}
            onClick={() => pickedProject && start({ projectId: pickedProject._id, projectName: pickedProject.name }, "login")}
          >
            Set up and sign in
          </Button>
        </div>
      ))}

      <Dialog open={session !== undefined} onOpenChange={(open) => { if (!open) closeDialog(); }}>
        <DialogContent
          className="sm:max-w-2xl"
          // A stray click must not end a sign-in, and in the terminal Escape is Claude Code's.
          onInteractOutside={(event) => event.preventDefault()}
          onEscapeKeyDown={(event) => { if (document.activeElement?.closest(".xterm")) event.preventDefault(); }}
        >
          <DialogHeader>
            <DialogTitle>Sign in to Claude Code</DialogTitle>
            <DialogDescription>
              {session?.command === "other"
                ? "This is Claude Code on your machine. Choose how to sign in, finish there, then close this window."
                : "This is Claude Code on your machine. Open the sign-in page, sign in with Anthropic, and paste the code you get back here."}
              {" "}What you type goes straight to the machine, not through Codenaya&apos;s servers.
            </DialogDescription>
          </DialogHeader>
          {session?.terminal ? (
            <MachineTerminal key={session.terminal.ticket} {...session.terminal} onClosed={(code) => onTerminalClosed(session, code)} />
          ) : session?.problem ? (
            <div className="space-y-3 max-sm:**:data-[slot=button]:min-h-11">
              <div role="alert"><SettingsStatus state="failed">{session.problem}</SettingsStatus></div>
              <Button type="button" size="sm" onClick={() => start(session, session.command)}>
                {session.isElsewhere ? "Use it here" : "Try again"}
              </Button>
            </div>
          ) : (
            <SettingsLoading>
              {session?.isChecking ? "Checking your sign-in..." : "Getting the machine ready. The first time takes longer, because it installs Claude Code."}
            </SettingsLoading>
          )}
        </DialogContent>
      </Dialog>

      <AlertDialog open={toDelete !== undefined} onOpenChange={(open) => { if (!open) setToDelete(undefined); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete the machine for {toDelete?.projectName}?</AlertDialogTitle>
            <AlertDialogDescription>
              This deletes everything on it, your sign-in included. The project itself stays as it is.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy !== undefined}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className={buttonVariants({ variant: "destructive" })}
              disabled={busy !== undefined}
              onClick={(event) => {
                // Stays open until the answer.
                event.preventDefault();
                if (toDelete) void deleteMachine(toDelete);
              }}
            >
              {busy !== undefined ? "Deleting..." : "Delete machine"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </SettingsSection>
  );
};
