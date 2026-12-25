import type { FunctionReturnType } from "convex/server";
import { PencilIcon, PlayIcon, PlusIcon, Trash2Icon } from "lucide-react";
import { type FormEvent, type MouseEvent, useRef, useState } from "react";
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
import { Textarea } from "@/components/ui/textarea";
import { convexErrorMessage } from "@/lib/convex-error";

import type { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { useBotsOff } from "../hooks/use-bots";
import {
  useCreatePipeline, useEndPipelineRun, usePipelines, useRemovePipeline, useUpdatePipeline,
} from "../hooks/use-pipelines";
import {
  BOT_NAME_MAX_LENGTH, MAX_PIPELINES_PER_PROJECT, MAX_PIPELINE_STAGES, MIN_PIPELINE_STAGES, PIPELINE_NOTE_MAX_LENGTH,
  STAGE_INSTRUCTION_MAX_LENGTH, validatePipeline,
} from "../limits";
import { createPipelinePress, decidePipelineStage, requestError, stopBotRun } from "../requests";
import { BOTS_OFF_ID, focusHeading } from "./bot-look";
import { OpenChat } from "./open-chat";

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
            Bots that work one after the other. After each one you approve the next, or send the work back. One runs at a time.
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
            <PipelineRow key={pipeline._id} projectId={projectId} pipeline={pipeline} onEdit={() => setEditing(pipeline)} />
          ))}
        </ul>
      )}
      <Dialog open={editing !== null} onOpenChange={(open) => !open && setEditing(null)}>
        {/* Only the stages scroll, so Cancel and Save stay in view. */}
        <DialogContent className="flex max-h-[90dvh] flex-col sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{editing === "new" ? "New pipeline" : "Edit pipeline"}</DialogTitle>
            <DialogDescription>
              {MIN_PIPELINE_STAGES} to {MAX_PIPELINE_STAGES} stages, in order. After each one you look at the result and
              decide how it goes on. A run that is going keeps the stages it started with.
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

type StageDraft = { botId: string; instruction: string };
const NO_STAGE: StageDraft = { botId: "", instruction: "" };

const PipelineForm = ({ projectId, bots, pipeline, onDone }: {
  projectId: Id<"projects">; bots: readonly Bot[]; pipeline?: PipelineView; onDone: () => void;
}) => {
  const create = useCreatePipeline();
  const update = useUpdatePipeline();
  const [name, setName] = useState(pipeline?.name ?? "");
  const [stages, setStages] = useState<StageDraft[]>(() =>
    // A bot that was deleted has to be picked again.
    pipeline?.stages.map((stage) => ({ botId: stage.name === null ? "" : stage.botId, instruction: stage.instruction })) ??
    Array.from({ length: MIN_PIPELINE_STAGES }, () => NO_STAGE));
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const change = (at: number, fields: Partial<StageDraft>) =>
    setStages(stages.map((stage, i) => (i === at ? { ...stage, ...fields } : stage)));

  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (saving) return;
    const picked = stages.flatMap(({ botId, instruction }) => {
      const bot = bots.find(({ _id }) => _id === botId);
      return bot ? [{ botId: bot._id, instruction: instruction.trim() }] : [];
    });
    const invalid = picked.length < stages.length
      ? "Pick a bot for every stage"
      : validatePipeline({ name: name.trim(), stages: picked });
    setError(invalid);
    if (invalid) return;
    setSaving(true);
    try {
      if (pipeline) await update({ pipelineId: pipeline._id, name, stages: picked });
      else await create({ projectId, name, stages: picked });
      onDone();
    } catch (failure) {
      setError(convexErrorMessage(failure, "Unable to save the pipeline"));
      setSaving(false);
    }
  };

  return (
    <form onSubmit={(event) => void save(event)} className="flex min-h-0 flex-col gap-4">
      <div className="-mx-6 flex min-h-0 flex-col gap-5 overflow-y-auto border-b px-6 pt-1 pb-5">
        <Field>
          <FieldLabel htmlFor="pipeline-name">Name</FieldLabel>
          <Input id="pipeline-name" value={name} maxLength={BOT_NAME_MAX_LENGTH} onChange={(event) => setName(event.target.value)} />
        </Field>
        {stages.map(({ botId, instruction }, i) => (
          <div key={i} role="group" aria-label={`Stage ${i + 1}`} className="flex flex-col gap-3">
            <div className="flex min-h-8 items-center justify-between gap-3">
              <p className="text-sm font-medium">Stage {i + 1}</p>
              {stages.length > MIN_PIPELINE_STAGES && (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`Remove stage ${i + 1}`}
                  onClick={() => {
                    setStages(stages.filter((_, at) => at !== i));
                    // The button goes with its stage.
                    document.getElementById(`pipeline-stage-${Math.max(i - 1, 0)}`)?.focus();
                  }}
                >
                  <Trash2Icon aria-hidden="true" />
                </Button>
              )}
            </div>
            <Select value={botId} onValueChange={(picked) => change(i, { botId: picked })}>
              <SelectTrigger id={`pipeline-stage-${i}`} aria-label={`Bot of stage ${i + 1}`} className="w-full">
                <SelectValue placeholder="Pick a bot" />
              </SelectTrigger>
              <SelectContent position="popper">
                {bots.map((bot) => (
                  <SelectItem key={bot._id} value={bot._id}>{bot.name}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Textarea
              aria-label={`What stage ${i + 1} should do`}
              placeholder="What the bot should do in this stage."
              value={instruction}
              maxLength={STAGE_INSTRUCTION_MAX_LENGTH}
              className="max-h-48"
              onChange={(event) => change(i, { instruction: event.target.value })}
            />
          </div>
        ))}
        {stages.length < MAX_PIPELINE_STAGES && (
          <Button type="button" variant="outline" size="sm" className="self-start" onClick={() => setStages([...stages, NO_STAGE])}>
            <PlusIcon aria-hidden="true" />
            Add a stage
          </Button>
        )}
        {!pipeline && <p className="text-sm text-muted-foreground">A new pipeline is off until you switch it on.</p>}
      </div>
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

const PipelineRow = ({ projectId, pipeline, onEdit }: { projectId: Id<"projects">; pipeline: PipelineView; onEdit: () => void }) => {
  const row = useRef<HTMLLIElement>(null);
  const { _id: pipelineId, name, enabled, run, stages } = pipeline;
  const off = useBotsOff();
  const update = useUpdatePipeline();
  const remove = useRemovePipeline();
  const [starting, setStarting] = useState(false);
  const [reason, setReason] = useState<string | null>(null);
  const [press] = useState(() => createPipelinePress(pipelineId));
  const going = run?.state === "starting" || run?.state === "running" || run?.state === "waiting";
  const blocked = off || !enabled || going || starting;

  const start = async () => {
    if (blocked) return;
    setStarting(true);
    setReason(null);
    // Not blocked, so the run on screen is over.
    setReason(await press(run?._id));
    setStarting(false);
  };

  return (
    <li
      ref={row}
      tabIndex={-1}
      className="flex flex-wrap items-center gap-x-6 gap-y-3 border-b px-4 py-4 outline-hidden last:border-b-0 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset sm:px-6 md:px-8"
    >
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
      {/* A new run of a stage starts with an empty note. */}
      {run && (
        <PipelineProgress
          key={`${run._id}:${run.stages[doneStages(run) - 1]?.runId}`}
          projectId={projectId}
          run={run}
          onDecided={(pressed) => {
            if (document.activeElement === pressed || document.activeElement === document.body) row.current?.focus();
          }}
        />
      )}
    </li>
  );
};

const doneStages = ({ stages }: PipelineRun) => stages.filter(({ runId }) => runId).length;

/** The newest run of a pipeline: where it stands, and the owner's decision when it waits for one. */
const PipelineProgress = ({ projectId, run, onDecided }: {
  projectId: Id<"projects">; run: PipelineRun;
  /** The pressed button goes once the run moves on. */
  onDecided: (pressed: Element) => void;
}) => {
  const end = useEndPipelineRun();
  const [note, setNote] = useState("");
  const [noteMissing, setNoteMissing] = useState(false);
  const [busy, setBusy] = useState(false);
  const noteRef = useRef<HTMLTextAreaElement>(null);
  const started = doneStages(run);
  const last = run.stages[started - 1];
  const next = run.stages[started];

  const act = async (
    { currentTarget: pressed }: MouseEvent, work: () => Promise<unknown>, message: (error: unknown) => string | Promise<string>,
  ) => {
    if (busy) return;
    setBusy(true);
    try {
      await work();
      onDecided(pressed);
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
          <li key={i} className="flex flex-wrap items-center gap-x-3 wrap-anywhere">
            <span className="min-w-0">
              {i + 1}. {stage.name}:{" "}
              {i >= started ? "not started" : i < started - 1 || run.state === "waiting" || run.state === "completed" ? "done" : STATE[run.state].toLowerCase()}
            </span>
            {stage.conversationId && <OpenChat botName={stage.name} projectId={projectId} conversationId={stage.conversationId} />}
          </li>
        ))}
      </ol>
      {run.reason && <p className="wrap-anywhere text-warning">{run.reason}</p>}
      {run.state === "waiting" && last?.runId && next && (
        <>
          <p className="wrap-anywhere text-muted-foreground">
            Open the chat of {last.name} to see what it did. Then approve it, or say in the note what should change and send it back.
          </p>
          <Field>
            <FieldLabel htmlFor={`note-${run._id}`} className="font-normal">Note</FieldLabel>
            <Textarea
              ref={noteRef}
              id={`note-${run._id}`}
              value={note}
              maxLength={PIPELINE_NOTE_MAX_LENGTH}
              aria-invalid={noteMissing}
              aria-describedby={noteMissing ? `note-error-${run._id}` : undefined}
              className="max-h-48"
              onChange={(event) => {
                setNote(event.target.value);
                setNoteMissing(false);
              }}
            />
            {noteMissing && <FieldError id={`note-error-${run._id}`}>Say what should change.</FieldError>}
          </Field>
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              aria-disabled={busy}
              className="h-auto min-h-8 whitespace-normal aria-disabled:opacity-50"
              onClick={(event) => void act(event, () => decidePipelineStage(run._id, { runId: last.runId!, note }), requestError)}
            >
              {busy && <Spinner />}
              Approve and start {next.name}
            </Button>
            {run.canSendBack && (
              <Button
                variant="outline"
                size="sm"
                aria-disabled={busy}
                className="h-auto min-h-8 whitespace-normal aria-disabled:opacity-50"
                onClick={(event) => {
                  if (note.trim()) {
                    return void act(event, () => decidePipelineStage(run._id, { runId: last.runId!, note, sendBack: true }), requestError);
                  }
                  setNoteMissing(true);
                  noteRef.current?.focus();
                }}
              >
                Send back to {last.name}
              </Button>
            )}
            <Button
              variant="outline"
              size="sm"
              aria-disabled={busy}
              className="aria-disabled:opacity-50"
              onClick={(event) => void act(event, () => end({ pipelineRunId: run._id }), (error) => convexErrorMessage(error, "Unable to end it"))}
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
          onClick={(event) => void act(event, () => stopBotRun(last.runId!), requestError)}
        >
          Stop
        </Button>
      )}
    </div>
  );
};
