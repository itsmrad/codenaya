import type { FunctionReturnType } from "convex/server";
import { PencilIcon, PlayIcon, PlusIcon, Trash2Icon } from "lucide-react";
import { type FormEvent, useRef, useState } from "react";
import { toast } from "sonner";

import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Button, buttonVariants } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { convexErrorMessage } from "@/lib/convex-error";

import type { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { useBotsOff } from "../hooks/use-bots";
import {
  useCreatePipeline, useEndPipelineRun, usePipelines, useRemovePipeline, useUpdatePipeline,
} from "../hooks/use-pipelines";
import {
  BOT_NAME_MAX_LENGTH, MAX_PIPELINES_PER_PROJECT, MAX_PIPELINE_STAGES, PIPELINE_NOTE_MAX_LENGTH, validatePipeline,
} from "../limits";
import { approvePipelineStage, requestError, startPipeline, stopBotRun } from "../requests";
import { BOTS_OFF_ID, focusHeading } from "./bot-look";

export type PipelineView = FunctionReturnType<typeof api.botPipelines.list>[number];
type PipelineRun = NonNullable<PipelineView["run"]>;
interface Bot {
  _id: Id<"bots">;
  name: string;
}

/** A project's pipelines, under its bots. Not there until the project has two bots to put in one. */
export const Pipelines = ({ projectId, bots }: { projectId: Id<"projects">; bots: readonly Bot[] }) => {
  const pipelines = usePipelines(projectId);
  const [editing, setEditing] = useState<PipelineView | "new" | null>(null);
  if (!pipelines || (bots.length < 2 && pipelines.length === 0)) return null;
  return (
    <section aria-label="Pipelines" className="border-b">
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6 md:px-8">
        <div className="min-w-0 flex-1 basis-64">
          <h3 className="text-sm font-medium">Pipelines</h3>
          <p className="text-xs text-muted-foreground">
            Bots that work one after the other. Each next one waits until you approve.
          </p>
        </div>
        {bots.length >= 2 && pipelines.length < MAX_PIPELINES_PER_PROJECT && (
          <Button variant="outline" size="sm" onClick={() => setEditing("new")}>
            <PlusIcon aria-hidden="true" />
            New pipeline
          </Button>
        )}
      </div>
      {pipelines.length > 0 && (
        <ul className="border-t">
          {pipelines.map((pipeline) => (
            <PipelineRow key={pipeline._id} pipeline={pipeline} onEdit={() => setEditing(pipeline)} />
          ))}
        </ul>
      )}
      <Dialog open={editing !== null} onOpenChange={(open) => !open && setEditing(null)}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{editing === "new" ? "New pipeline" : "Edit pipeline"}</DialogTitle>
            <DialogDescription>
              Up to {MAX_PIPELINE_STAGES} bots of this project, in order. After each one you look at the result and
              approve the next. A run that is going keeps the bots it started with.
            </DialogDescription>
          </DialogHeader>
          {editing && (
            <PipelineForm
              projectId={projectId}
              bots={bots}
              pipeline={editing === "new" ? undefined : editing}
              onDone={() => setEditing(null)}
            />
          )}
        </DialogContent>
      </Dialog>
    </section>
  );
};

const NO_STAGE = "none";

const PipelineForm = ({ projectId, bots, pipeline, onDone }: {
  projectId: Id<"projects">; bots: readonly Bot[]; pipeline?: PipelineView; onDone: () => void;
}) => {
  const create = useCreatePipeline();
  const update = useUpdatePipeline();
  const [name, setName] = useState(pipeline?.name ?? "");
  const [picks, setPicks] = useState<string[]>(() =>
    Array.from({ length: MAX_PIPELINE_STAGES }, (_, i) => {
      const stage = pipeline?.stages[i];
      // One that was deleted has to be picked again.
      return stage?.name ? stage.botId : "";
    }));
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (saving) return;
    const botIds = bots.length ? picks.flatMap((pick) => bots.find(({ _id }) => _id === pick)?._id ?? []) : [];
    const invalid = !picks[0] || !picks[1] ? "Pick a bot for the first two stages" : validatePipeline({ name: name.trim(), botIds });
    setError(invalid);
    if (invalid) return;
    setSaving(true);
    try {
      if (pipeline) await update({ pipelineId: pipeline._id, name, botIds });
      else await create({ projectId, name, botIds });
      onDone();
    } catch (failure) {
      setError(convexErrorMessage(failure, "Unable to save the pipeline"));
      setSaving(false);
    }
  };

  return (
    <form onSubmit={(event) => void save(event)} className="flex flex-col gap-5">
      <Field>
        <FieldLabel htmlFor="pipeline-name">Name</FieldLabel>
        <Input id="pipeline-name" value={name} maxLength={BOT_NAME_MAX_LENGTH} onChange={(event) => setName(event.target.value)} />
      </Field>
      {picks.map((pick, i) => (
        <Field key={i}>
          <FieldLabel htmlFor={`pipeline-stage-${i}`}>Stage {i + 1}{i > 1 && " (optional)"}</FieldLabel>
          <Select
            value={pick}
            onValueChange={(picked) => setPicks(picks.map((old, at) => (at === i ? (picked === NO_STAGE ? "" : picked) : old)))}
          >
            <SelectTrigger id={`pipeline-stage-${i}`} className="w-full">
              <SelectValue placeholder={i > 1 ? "No third stage" : "Pick a bot"} />
            </SelectTrigger>
            <SelectContent position="popper">
              {i > 1 && <SelectItem value={NO_STAGE}>No third stage</SelectItem>}
              {bots.map((bot) => (
                <SelectItem key={bot._id} value={bot._id}>{bot.name}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
      ))}
      {!pipeline && <p className="text-sm text-muted-foreground">A new pipeline is off until you switch it on.</p>}
      {error && <FieldError>{error}</FieldError>}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>Cancel</Button>
        <Button type="submit" disabled={saving}>{saving && <Spinner />}Save</Button>
      </DialogFooter>
    </form>
  );
};

const STATE: Record<PipelineRun["state"], string> = {
  starting: "Starting the next bot",
  running: "Running",
  waiting: "Waits for your approval",
  completed: "Completed",
  failed: "Failed",
  stopped: "Stopped",
  ended: "Ended by you",
};

const PipelineRow = ({ pipeline, onEdit }: { pipeline: PipelineView; onEdit: () => void }) => {
  const { _id: pipelineId, name, enabled, run, stages } = pipeline;
  const off = useBotsOff();
  const update = useUpdatePipeline();
  const remove = useRemovePipeline();
  const [starting, setStarting] = useState(false);
  const [reason, setReason] = useState<string | null>(null);
  // Kept while a press got no answer, so pressing again can't start it twice.
  const requestId = useRef<string | null>(null);
  const going = run?.state === "starting" || run?.state === "running" || run?.state === "waiting";
  const blocked = off || !enabled || going || starting;

  const start = async () => {
    if (blocked) return;
    setStarting(true);
    setReason(null);
    requestId.current ??= crypto.randomUUID();
    try {
      await startPipeline(pipelineId, requestId.current);
      requestId.current = null;
    } catch (error) {
      setReason(await requestError(error));
    }
    setStarting(false);
  };

  return (
    <li className="flex flex-wrap items-center gap-x-6 gap-y-3 border-b px-4 py-4 last:border-b-0 sm:px-6 md:px-8">
      <div className="min-w-0 flex-1 basis-64">
        <h4 className="truncate text-[15px] font-medium">{name}</h4>
        <p className="text-sm wrap-anywhere text-muted-foreground">
          {stages.map((stage) => stage.name ?? "Deleted bot").join(", then ")}
        </p>
      </div>
      <div className="flex flex-1 items-center justify-between gap-4 sm:flex-none">
        <label className="flex w-14 items-center gap-2 text-xs text-muted-foreground">
          <Switch
            checked={enabled}
            onCheckedChange={(on) =>
              void update({ pipelineId, enabled: on }).catch((error: unknown) =>
                toast.error(convexErrorMessage(error, "Unable to change the pipeline")))}
            aria-label={`${name} enabled`}
          />
          {enabled ? "On" : "Off"}
        </label>
        <div className="flex items-center gap-1">
          <Button
            variant="outline"
            size="sm"
            onClick={() => void start()}
            aria-disabled={blocked}
            aria-describedby={off ? BOTS_OFF_ID : undefined}
            aria-label={`Start ${name}`}
            className="aria-disabled:opacity-50"
          >
            {starting ? <Spinner /> : <PlayIcon aria-hidden="true" />}
            Start
          </Button>
          <Button variant="ghost" size="icon-sm" onClick={onEdit} aria-label={`Edit ${name}`}>
            <PencilIcon aria-hidden="true" />
          </Button>
          <AlertDialog>
            <AlertDialogTrigger asChild>
              <Button variant="ghost" size="icon-sm" aria-label={`Delete ${name}`}>
                <Trash2Icon aria-hidden="true" />
              </Button>
            </AlertDialogTrigger>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle className="wrap-anywhere">Delete {name}?</AlertDialogTitle>
                <AlertDialogDescription>
                  Its bots stay. A bot that is running finishes its work, and no other one starts after it.
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>Cancel</AlertDialogCancel>
                <AlertDialogAction
                  className={buttonVariants({ variant: "destructive" })}
                  onClick={() =>
                    void remove({ pipelineId }).then(focusHeading, (error: unknown) =>
                      toast.error(convexErrorMessage(error, "Unable to delete the pipeline")))}
                >
                  Delete pipeline
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </div>
      </div>
      {reason && (
        <p role="alert" className="basis-full rounded-md bg-warning-surface px-3 py-2 text-sm text-warning">{reason}</p>
      )}
      {/* A new stage starts with an empty note. */}
      {run && <PipelineProgress key={`${run._id}:${doneStages(run)}`} run={run} />}
    </li>
  );
};

const doneStages = ({ stages }: PipelineRun) => stages.filter(({ runId }) => runId).length;

/** The newest run of a pipeline: where it stands, and the owner's decision when it waits for one. */
const PipelineProgress = ({ run }: { run: PipelineRun }) => {
  const end = useEndPipelineRun();
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const started = doneStages(run);
  const last = run.stages[started - 1];
  const next = run.stages[started];

  const act = async (work: () => Promise<unknown>, message: (error: unknown) => string | Promise<string>) => {
    if (busy) return;
    setBusy(true);
    try {
      await work();
    } catch (error) {
      toast.error(await message(error));
    }
    setBusy(false);
  };

  return (
    <div role="group" aria-label="Last run" className="flex basis-full flex-col gap-3 rounded-md border bg-well px-3 py-3 text-sm">
      <p role="status" className="font-medium">
        {STATE[run.state]}
        {run.state === "running" && last && `: ${last.name}, stage ${started} of ${run.stages.length}`}
      </p>
      <ol className="flex flex-col gap-1 text-muted-foreground">
        {run.stages.map((stage, i) => (
          <li key={i} className="wrap-anywhere">
            {i + 1}. {stage.name}:{" "}
            {i >= started ? "not started" : i < started - 1 || run.state === "waiting" || run.state === "completed" ? "done" : STATE[run.state].toLowerCase()}
          </li>
        ))}
      </ol>
      {run.reason && <p className="wrap-anywhere text-warning">{run.reason}</p>}
      {run.state === "waiting" && last?.runId && next && (
        <>
          <p className="text-muted-foreground">Look at what {last.name} did in the list of runs below, then decide.</p>
          <Field>
            <FieldLabel htmlFor={`note-${run._id}`} className="font-normal">Note for {next.name} (optional)</FieldLabel>
            <Input id={`note-${run._id}`} value={note} maxLength={PIPELINE_NOTE_MAX_LENGTH} onChange={(event) => setNote(event.target.value)} />
          </Field>
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              aria-disabled={busy}
              className="h-auto min-h-8 whitespace-normal aria-disabled:opacity-50"
              onClick={() => void act(() => approvePipelineStage(run._id, last.runId!, note), requestError)}
            >
              {busy && <Spinner />}
              Approve and start {next.name}
            </Button>
            <Button
              variant="outline"
              size="sm"
              aria-disabled={busy}
              className="aria-disabled:opacity-50"
              onClick={() => void act(() => end({ pipelineRunId: run._id }), (error) => convexErrorMessage(error, "Unable to end it"))}
            >
              End here
            </Button>
          </div>
        </>
      )}
      {run.state === "running" && last?.runId && (
        <Button
          variant="outline"
          size="sm"
          aria-disabled={busy}
          className="self-start aria-disabled:opacity-50"
          onClick={() => void act(() => stopBotRun(last.runId!), requestError)}
        >
          Stop
        </Button>
      )}
    </div>
  );
};
