"use client";

import { useRef, useState } from "react";
import { toast } from "sonner";

import { Glyph } from "@/components/glyph/glyph";
import { BOT_MARKS, GLYPHS } from "@/components/glyph/glyphs";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldDescription, FieldError, FieldLabel, FieldLegend, FieldSet } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { AUTO_MODEL_ID } from "@/features/ai-providers/auto-route";
import { useAiProviderKeys, usePlatformModels } from "@/features/ai-providers/hooks/use-ai-providers";
import { CHATGPT_PROVIDER, keyModels } from "@/features/ai-providers/registry";
import { AgentModelSelect } from "@/features/conversations/components/agent-model-select";
import { convexErrorMessage } from "@/lib/convex-error";

import type { Id } from "../../../../convex/_generated/dataModel";
import {
  type BotForm,
  type ScheduleForm,
  changedFields,
  changedSchedule,
  emptyForm,
  formOfBot,
  scheduleFormOf,
  toFields,
} from "../form";
import { useBotsOff, useCreateBot, useSetBotSchedule, useUpdateBot } from "../hooks/use-bots";
import {
  BOT_INSTRUCTIONS_MAX_LENGTH,
  BOT_NAME_MAX_LENGTH,
  BOT_TOOLS,
  MAX_OWN_KEY_TOKENS_PER_RUN,
  MAX_RUNS_PER_BOT_PER_DAY,
  READ_TOOLS,
  SAVE_NOTES_TOOL,
  validateBot,
} from "../limits";
import { validateSchedule } from "../schedule";
import type { BotTemplate } from "../templates";
import { focusHeading, markOf } from "./bot-look";
import { CheckList, HandoffPicks, ProjectPicks, TemplatePicks } from "./bot-picks";
import type { BotView } from "./bot-row";
import { ScheduleFields } from "./bot-schedule";

export type BotEditorTarget = { kind: "create" } | { kind: "edit"; bot: BotView };
type Projects = { _id: Id<"projects">; name: string }[];

interface EditorProps {
  projects: Projects;
  /** The bots as the server holds them now; a target is as it was when opened. */
  bots: BotView[];
  /** What a new bot's model picker starts on. */
  defaultModel: BotForm["model"];
}

/** Creates or edits a bot. `target` null is closed. */
export const BotEditorDialog = ({
  target,
  onClose,
  ...props
}: EditorProps & { target: BotEditorTarget | null; onClose: () => void }) => {
  const [dirty, setDirty] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  // Where the discard prompt was opened from, to go back to on "Keep editing".
  const field = useRef<HTMLElement | null>(null);
  const close = () => {
    field.current = null;
    setDirty(false);
    setConfirmDiscard(false);
    onClose();
  };
  const requestClose = () => (dirty ? setConfirmDiscard(true) : close());
  const opener = useRef<HTMLElement | null>(null);

  return (
    <Dialog open={target !== null} onOpenChange={(open) => !open && requestClose()}>
      <DialogContent
        className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl"
        // Opened without a DialogTrigger, so the dialog doesn't know where focus came from.
        onOpenAutoFocus={() => {
          opener.current = document.activeElement as HTMLElement | null;
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          if (opener.current?.isConnected) opener.current.focus();
          else focusHeading();
        }}
      >
        <DialogHeader>
          <DialogTitle className="wrap-anywhere">{target?.kind === "edit" ? `Edit ${target.bot.name}` : "New bot"}</DialogTitle>
          <DialogDescription>A bot works in one project and only with what you allow below.</DialogDescription>
        </DialogHeader>
        {target && (
          <BotEditorForm {...props} target={target} onDirtyChange={setDirty} onCancel={requestClose} onSaved={close} />
        )}
      </DialogContent>
      <AlertDialog open={confirmDiscard} onOpenChange={setConfirmDiscard}>
        <AlertDialogContent
          onOpenAutoFocus={() => {
            field.current = document.activeElement as HTMLElement | null;
          }}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            field.current?.focus();
          }}
        >
          <AlertDialogHeader>
            <AlertDialogTitle>Discard changes?</AlertDialogTitle>
            <AlertDialogDescription>Your unsaved changes to this bot will be lost.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep editing</AlertDialogCancel>
            <AlertDialogAction onClick={close}>Discard</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Dialog>
  );
};

/** What the picked model is called when the picker no longer lists it, else null. */
function useGoneModel({ keyId, modelId }: BotForm["model"]) {
  const keys = useAiProviderKeys();
  const platform = usePlatformModels();
  if (keyId) {
    const key = keys?.find((candidate) => candidate._id === keyId);
    if (keys && !key) return "Deleted API key";
    if (key?.provider === CHATGPT_PROVIDER) return "Bots can't use a ChatGPT plan";
    return key && !keyModels(key).some((model) => model.id === modelId) ? `Unavailable model: ${modelId}` : null;
  }
  // Auto is always there: the server runs it on the default even when the list leaves it out.
  const listed =
    modelId === AUTO_MODEL_ID || !platform || platform.lockedModelIds.includes(modelId) || platform.models.some((model) => model.id === modelId);
  return listed ? null : `Unavailable model: ${modelId}`;
}


const TOOL_LABELS: Record<string, string> = {
  listFiles: "List files",
  readFiles: "Read files",
  searchFiles: "Search files",
  writeFiles: "Write files",
  createFiles: "Create files",
  updateFile: "Replace a file",
  editFile: "Edit part of a file",
  createFolder: "Create folders",
  renameFile: "Rename files and folders",
  deleteFiles: "Delete files and folders",
};
const toolOptions = (names: readonly string[]) => names.map((value) => ({ value, label: TOOL_LABELS[value] ?? value }));

export const BotEditorForm = ({
  target,
  projects,
  bots,
  defaultModel,
  onDirtyChange,
  onCancel,
  onSaved,
}: EditorProps & {
  target: BotEditorTarget;
  onDirtyChange: (dirty: boolean) => void;
  onCancel: () => void;
  onSaved: () => void;
}) => {
  const createBot = useCreateBot();
  const updateBot = useUpdateBot();
  const setBotSchedule = useSetBotSchedule();
  const off = useBotsOff();
  const bot = target.kind === "edit" ? target.bot : undefined;

  const [initial] = useState(() => (bot ? formOfBot(bot, markOf(bot.mark)) : emptyForm(BOT_MARKS[0], defaultModel)));
  const [form, setForm] = useState(initial);
  const [initialSchedule, setInitialSchedule] = useState(() => scheduleFormOf(bot?.schedule));
  const [schedule, setSchedule] = useState(initialSchedule);
  // What the server holds. A save that got as far as the bot moves these on, so the next one doesn't make another.
  const [botId, setBotId] = useState(bot?._id);
  const [saved, setSaved] = useState(initial);
  const [projectId, setProjectId] = useState(bot?.projectId ?? (projects.length === 1 ? projects[0]._id : undefined));
  const [error, setError] = useState<string | null>(null);
  const [template, setTemplate] = useState<BotTemplate>();
  // What picks wrote, so that the next one can tell it from the owner's own choices.
  const [pickedSchedule, setPickedSchedule] = useState(initialSchedule);
  const [pickedTools, setPickedTools] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const goneModel = useGoneModel(form.model);
  const others = bots.filter((other) => other.projectId === projectId && other._id !== botId);
  // The server refuses a list with a bot that has been deleted.
  const stillThere = (ids: BotForm["handoffBotIds"]) => ids.filter((id) => others.some((other) => other._id === id));

  // The server switches schedules off by itself. Take that in (or a switch-on from elsewhere), so that
  // saving can't undo what the owner hasn't seen. Their own unsaved schedule fields stay.
  const liveBot = bots.find((candidate) => candidate._id === botId);
  if (liveBot && (liveBot.schedule?.nextRunAt !== undefined) !== initialSchedule.on) {
    const live = scheduleFormOf(liveBot.schedule);
    // With nothing unsaved, what a switched-off form still holds is not theirs to keep.
    const mine = changedSchedule(initialSchedule, schedule)
      ? Object.entries(schedule).filter(([key, value]) => key !== "on" && value !== initialSchedule[key as keyof ScheduleForm])
      : [];
    setInitialSchedule(live);
    setSchedule({ ...live, ...Object.fromEntries(mine) });
  }

  const report = (nextForm: BotForm, nextSchedule: ScheduleForm) =>
    onDirtyChange(
      Object.keys(changedFields(saved, nextForm)).length > 0 || changedSchedule(initialSchedule, nextSchedule) !== null,
    );
  const patch = (changes: Partial<BotForm>) => {
    const next = { ...form, ...changes };
    setForm(next);
    report(next, schedule);
  };
  const patchSchedule = (next: ScheduleForm) => {
    setSchedule(next);
    report(form, next);
  };
  // A ready-made bot never replaces what the owner wrote or scheduled.
  const ownText =
    (form.name !== "" && form.name !== template?.name) ||
    (form.instructions !== "" && form.instructions !== template?.instructions);
  const pickTemplate = (picked: BotTemplate) => {
    // Tools ticked for the last pick go, unless this one needs them too.
    const dropped = pickedTools.filter((name) => !picked.toolNames.includes(name));
    const toolNames = form.toolNames.filter((name) => !dropped.includes(name));
    const nextForm = { ...form, name: picked.name, instructions: picked.instructions, toolNames };
    const ownSchedule = Object.entries(schedule).some(
      ([key, value]) => value !== pickedSchedule[key as keyof ScheduleForm],
    );
    const nextSchedule = ownSchedule
      ? schedule
      : { ...schedule, ...picked.schedule, weekday: picked.schedule.weekday ?? schedule.weekday, on: true };
    setTemplate(picked);
    setPickedTools(pickedTools.filter((name) => !dropped.includes(name)));
    setForm(nextForm);
    if (!ownSchedule) {
      setSchedule(nextSchedule);
      setPickedSchedule(nextSchedule);
    }
    report(nextForm, nextSchedule);
  };
  const toolsTicked = template?.toolNames.every((name) => form.toolNames.includes(name));
  const tickTools = (names: string[]) => {
    const added = names.filter((name) => !form.toolNames.includes(name));
    setPickedTools([...pickedTools, ...added]);
    patch({ toolNames: [...form.toolNames, ...added] });
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    const fields = toFields(form);
    const newSchedule = changedSchedule(initialSchedule, schedule);
    const invalid = projectId
      ? (validateBot(fields) ?? (newSchedule && validateSchedule(newSchedule.schedule)))
      : "Pick a project";
    setError(invalid);
    if (invalid || !projectId) return;

    setSaving(true);
    let id = botId;
    let botSaved = false;
    try {
      const changes = changedFields(saved, form);
      if (!id) {
        id = await createBot({ projectId, ...fields, handoffBotIds: stillThere(form.handoffBotIds) });
        setBotId(id);
      } else if (Object.keys(changes).length > 0) {
        if (changes.handoffBotIds) changes.handoffBotIds = stillThere(changes.handoffBotIds);
        await updateBot({ botId: id, ...changes });
      }
      setSaved(form);
      botSaved = true;
      if (newSchedule) await setBotSchedule({ botId: id, ...newSchedule });
      toast.success(bot ? `Saved ${fields.name}` : `Created ${fields.name}`);
      onSaved();
    } catch (caught) {
      setError(
        botSaved
          ? `The bot is saved, but its schedule isn't. ${convexErrorMessage(caught, "Try saving again.")}`
          : convexErrorMessage(caught, "Unable to save the bot"),
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={submit} noValidate className="flex min-w-0 flex-col gap-5">
      {!bot && (
        <Field>
          <FieldLabel htmlFor="bot-project">Project</FieldLabel>
          <Select
            value={projectId ?? ""}
            // Set once the bot exists: a bot doesn't change projects.
            disabled={botId !== undefined}
            onValueChange={(value) => {
              setProjectId(value as Id<"projects">);
              // Skills and connections belong to a project.
              patch({ skillKeys: [], connectionIds: [], handoffBotIds: [] });
            }}
          >
            <SelectTrigger id="bot-project" className="w-full">
              <SelectValue placeholder="Pick a project" />
            </SelectTrigger>
            <SelectContent position="popper" className="max-h-72">
              {projects.map((project) => (
                <SelectItem key={project._id} value={project._id}>
                  {project.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
      )}

      {!botId && <TemplatePicks picked={template} disabled={ownText} onPick={pickTemplate} />}

      <FieldSet className="gap-0">
        <FieldLegend variant="label">Mark</FieldLegend>
        <RadioGroup value={form.mark} onValueChange={(mark) => patch({ mark })} className="flex flex-wrap gap-2">
          {BOT_MARKS.map((mark) => (
            <label
              key={mark}
              className="relative flex size-11 cursor-pointer items-center justify-center rounded-md border bg-well text-muted-foreground transition-colors duration-150 hover:text-foreground has-data-[state=checked]:border-brand has-data-[state=checked]:bg-brand/10 has-data-[state=checked]:text-foreground has-focus-visible:ring-2 has-focus-visible:ring-ring motion-reduce:transition-none"
            >
              <RadioGroupItem value={mark} aria-label={GLYPHS[mark].label} className="sr-only" />
              <Glyph name={mark} size={20} />
            </label>
          ))}
        </RadioGroup>
      </FieldSet>

      <Field>
        <FieldLabel htmlFor="bot-name">Name</FieldLabel>
        <Input
          id="bot-name"
          value={form.name}
          onChange={(event) => patch({ name: event.target.value })}
          maxLength={BOT_NAME_MAX_LENGTH}
          placeholder="Tidy up"
          autoComplete="off"
        />
      </Field>

      <Field>
        <FieldLabel htmlFor="bot-instructions">Instructions</FieldLabel>
        <Textarea
          id="bot-instructions"
          value={form.instructions}
          onChange={(event) => patch({ instructions: event.target.value })}
          placeholder="What the bot should do each time it runs."
          className="max-h-64 min-h-28"
        />
        <FieldDescription className="text-xs tabular-nums">
          {form.instructions.length.toLocaleString("en-US")} / {BOT_INSTRUCTIONS_MAX_LENGTH.toLocaleString("en-US")}
        </FieldDescription>
      </Field>

      <FieldSet className="gap-0" aria-describedby={goneModel ? "bot-model-gone" : undefined}>
        <FieldLegend variant="label">Model</FieldLegend>
        <div className="relative">
          <AgentModelSelect
            withoutPlan
            value={form.model}
            // The picker's key ids are strings; the server checks them.
            onValueChange={(model) => patch({ model: model as BotForm["model"] })}
            triggerClassName="h-9 w-full border border-solid border-input px-3 text-sm font-normal text-foreground shadow-xs"
          />
          {/* The picker is blank for a pick it no longer lists. */}
          {goneModel && (
            <span className="pointer-events-none absolute inset-y-0 right-9 left-3 flex items-center">
              <span className="truncate text-sm text-warning">{goneModel}</span>
            </span>
          )}
        </div>
        {goneModel && (
          <FieldDescription id="bot-model-gone" className="mt-1.5">
            <span className="sr-only">{goneModel}. </span>Pick another model for this bot.
          </FieldDescription>
        )}
      </FieldSet>

      <FieldSet className="gap-2">
        <FieldLegend variant="label" className="mb-0">Allowed tools</FieldLegend>
        <FieldDescription>Nothing is ticked for you. The bot can do only what you tick.</FieldDescription>
        {template && !botId && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border bg-well px-3 py-2">
            <p className="min-w-0 flex-1 basis-52 text-sm">
              {template.name} needs: {template.toolNames.map((name) => TOOL_LABELS[name]).join(", ")}.
            </p>
            {/* Stays once used, so keyboard focus isn't lost. */}
            <Button
              type="button"
              variant="outline"
              size="sm"
              aria-disabled={toolsTicked}
              className="aria-disabled:opacity-50"
              onClick={() => tickTools(template.toolNames)}
            >
              {toolsTicked ? "Ticked" : "Tick these"}
            </Button>
          </div>
        )}
        <CheckList
          heading="Read the project"
          options={toolOptions(READ_TOOLS)}
          picked={form.toolNames}
          onChange={(toolNames) => patch({ toolNames })}
        />
        <CheckList
          heading="Change files (includes the build check)"
          options={toolOptions([...BOT_TOOLS].filter((name) => !READ_TOOLS.includes(name) && name !== SAVE_NOTES_TOOL))}
          picked={form.toolNames}
          onChange={(toolNames) => patch({ toolNames })}
        />
        <CheckList
          heading="Remember"
          options={[{
            value: SAVE_NOTES_TOOL,
            label: "Keep notes between runs",
            note: "For example, what it already reported. You can read and clear them.",
          }]}
          picked={form.toolNames}
          onChange={(toolNames) => patch({ toolNames })}
        />
      </FieldSet>

      {projectId && <ProjectPicks projectId={projectId} form={form} patch={patch} />}

      {projectId && (
        <HandoffPicks others={others} picked={form.handoffBotIds} onChange={(handoffBotIds) => patch({ handoffBotIds })} />
      )}

      <FieldSet className="gap-2">
        <FieldLegend variant="label" className="mb-0">Credit limits</FieldLegend>
        <FieldDescription>
          {form.model.keyId
            ? `With your own key, a run stops at about ${MAX_OWN_KEY_TOKENS_PER_RUN.toLocaleString("en-US")} tokens. These credit numbers only set how many runs a day it gets, ${MAX_RUNS_PER_BOT_PER_DAY} at most.`
            : "A run stops at about its limit: the last step, the summary and the title can go a little over."}
        </FieldDescription>
        <div className="grid gap-3 sm:grid-cols-2">
          {(
            [
              ["creditsPerRun", "Per run"],
              ["creditsPerDay", "Per day"],
            ] as const
          ).map(([key, label]) => (
            <Field key={key}>
              <FieldLabel htmlFor={`bot-${key}`} className="font-normal">{label}</FieldLabel>
              <Input
                id={`bot-${key}`}
                type="number"
                inputMode="numeric"
                min={1}
                step={1}
                value={form[key]}
                onChange={(event) => patch({ [key]: event.target.value })}
              />
            </Field>
          ))}
        </div>
      </FieldSet>

      <Field orientation="horizontal">
        <Switch id="bot-enabled" checked={form.enabled} onCheckedChange={(enabled) => patch({ enabled })} />
        <FieldLabel htmlFor="bot-enabled" className="font-normal">
          {form.enabled ? (off ? "On" : "On: it can be run") : "Off: it can't be run"}
        </FieldLabel>
      </Field>

      <ScheduleFields
        // A pick changes the schedule from outside: start the preview's clock again.
        key={template?.name}
        value={schedule}
        onChange={patchSchedule}
        botEnabled={form.enabled}
        ownKey={form.model.keyId !== undefined}
        creditsPerRun={Number(form.creditsPerRun)}
        offReason={liveBot?.schedule?.offReason}
      />

      {error && <FieldError>{error}</FieldError>}

      <DialogFooter>
        <Button type="button" variant="outline" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" disabled={saving}>
          {saving && <Spinner />}
          {botId ? "Save changes" : "Create bot"}
        </Button>
      </DialogFooter>
    </form>
  );
};
