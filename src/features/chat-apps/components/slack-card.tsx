"use client";

import { useState } from "react";
import { toast } from "sonner";
import { CopyIcon } from "lucide-react";

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { useProjects } from "@/features/projects/hooks/use-projects";
import { copyToClipboard } from "@/lib/clipboard";
import { convexErrorMessage } from "@/lib/convex-error";

import type { Id } from "../../../../convex/_generated/dataModel";
import { createSlackCode, slackCodeError, useDisconnectSlack, useSlackLink, useUpdateSlackLink } from "../hooks/use-slack-link";
import { DAILY_LIMITS } from "../limits";

/** Connects a Slack account, and says which project its requests go to and how many a day. */
export const SlackCard = () => {
  const link = useSlackLink();
  return (
    <Card>
      <CardHeader>
        <CardTitle>Slack</CardTitle>
        <CardDescription>
          Type <code>/codenaya</code> and a request in Slack. The work starts in your project, and the answer comes back to you there.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        {link === undefined ? (
          <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
            <Spinner className="size-4" /> Loading Slack...
          </p>
        ) : link ? <Connected link={link} /> : <ConnectWithCode />}
      </CardContent>
    </Card>
  );
};

const ConnectWithCode = () => {
  const [code, setCode] = useState<string>();
  const [creating, setCreating] = useState(false);
  const command = `/codenaya connect ${code}`;

  const handleCreate = async () => {
    setCreating(true);
    try {
      setCode(await createSlackCode());
    } catch (error) {
      toast.error(slackCodeError(error));
    } finally {
      setCreating(false);
    }
  };

  return (
    <div className="space-y-3">
      {code && (
        <div role="status" className="space-y-2">
          <p className="text-sm">Type this in Slack:</p>
          <div className="flex items-center gap-2">
            <code className="min-w-0 rounded-md border border-border bg-muted/50 px-3 py-2 text-sm break-words">{command}</code>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label="Copy the command"
              onClick={() => void copyToClipboard(command, "Command copied")}
            >
              <CopyIcon aria-hidden="true" />
            </Button>
          </div>
          <p className="text-sm text-muted-foreground">
            The code works once, for 10 minutes. Don&apos;t give it to anyone: it lets a Slack account start work in your projects.
          </p>
        </div>
      )}
      <Button type="button" variant={code ? "outline" : "default"} disabled={creating} onClick={() => void handleCreate()}>
        {creating && <Spinner />}
        {code ? "Create a new code" : "Create code"}
      </Button>
    </div>
  );
};

const Connected = ({ link }: { link: NonNullable<ReturnType<typeof useSlackLink>> }) => {
  const projects = useProjects();
  const update = useUpdateSlackLink();
  const disconnect = useDisconnectSlack();
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  // An archived or deleted project takes no requests, so it shows as none.
  const projectId = projects?.some(({ _id }) => _id === link.projectId) ? link.projectId : null;

  const save = (changes: Parameters<typeof update>[0]) => {
    update(changes).catch((error: unknown) => toast.error(convexErrorMessage(error, "Couldn't save this. Try again.")));
  };

  const handleDisconnect = async () => {
    setDisconnecting(true);
    try {
      await disconnect({});
      toast.success("Slack is disconnected");
    } catch (error) {
      toast.error(convexErrorMessage(error, "Couldn't disconnect Slack. Try again."));
      setDisconnecting(false);
    }
  };

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="min-w-0 text-sm break-words">
          Connected as <span className="font-medium">{link.slackUserName || "a Slack user"}</span>
          {link.teamName && <> in <span className="font-medium">{link.teamName}</span></>}
        </p>
        <Button type="button" variant="outline" size="sm" onClick={() => setConfirmOpen(true)}>Disconnect</Button>
      </div>
      <Field>
        <FieldLabel htmlFor="slack-project">Project</FieldLabel>
        <Select
          value={projectId ?? ""}
          disabled={projects === undefined}
          onValueChange={(value) => value && save({ projectId: value as Id<"projects"> })}
        >
          <SelectTrigger id="slack-project" className="w-full sm:w-80">
            <SelectValue placeholder="Choose a project" />
          </SelectTrigger>
          <SelectContent position="popper" className="max-h-80">
            {projects?.map(({ _id, name }) => <SelectItem key={_id} value={_id}>{name}</SelectItem>)}
          </SelectContent>
        </Select>
        <FieldDescription>
          {projects && !projectId ? "Nothing starts from Slack until you choose one." : "Each request opens a new chat there."}
        </FieldDescription>
      </Field>
      <Field>
        <FieldLabel htmlFor="slack-limit">Requests per day</FieldLabel>
        <Select value={String(link.dailyLimit)} onValueChange={(value) => value && save({ dailyLimit: Number(value) })}>
          <SelectTrigger id="slack-limit" className="w-full sm:w-80">
            <SelectValue />
          </SelectTrigger>
          <SelectContent position="popper">
            {DAILY_LIMITS.map((limit) => <SelectItem key={limit} value={String(limit)}>{limit}</SelectItem>)}
          </SelectContent>
        </Select>
        <FieldDescription>Each request is a run on your default model, and costs what it costs in the chat.</FieldDescription>
      </Field>

      <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Disconnect Slack?</AlertDialogTitle>
            <AlertDialogDescription>
              Nothing more starts from Slack. Runs that are going finish, but you find their answers only in Codenaya.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={disconnecting}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={disconnecting}
              onClick={(event) => {
                // Stay open while the mutation runs so the pending state shows.
                event.preventDefault();
                void handleDisconnect();
              }}
            >
              {disconnecting ? "Disconnecting..." : "Disconnect"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
};
