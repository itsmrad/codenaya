"use client";

import { useState } from "react";
import { toast } from "sonner";

import { Glyph } from "@/components/glyph/glyph";
import { BOT_MARKS, GLYPHS } from "@/components/glyph/glyphs";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldDescription, FieldError, FieldLabel, FieldLegend, FieldSet } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { AgentModelSelect } from "@/features/conversations/components/agent-model-select";
import { useProjectConnections } from "@/features/integrations/hooks/use-integrations";
import { useProjectSkills } from "@/features/skills/hooks/use-skills";
import { convexErrorMessage } from "@/lib/convex-error";

import type { Id } from "../../../../convex/_generated/dataModel";
import { type BotForm, changedFields, emptyForm, formOfBot, toFields } from "../form";
import { useCreateBot, useUpdateBot } from "../hooks/use-bots";
import { BOT_INSTRUCTIONS_MAX_LENGTH, BOT_NAME_MAX_LENGTH, BOT_TOOLS, validateBot } from "../limits";
import { markOf } from "./bot-look";
import type { BotView } from "./bot-row";

export type BotEditorTarget = { kind: "create" } | { kind: "edit"; bot: BotView };
type Projects = { _id: Id<"projects">; name: string }[];

interface EditorProps {
  projects: Projects;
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
  const close = () => {
    setDirty(false);
    setConfirmDiscard(false);
    onClose();
  };
  const requestClose = () => (dirty ? setConfirmDiscard(true) : close());

  return (
    <Dialog open={target !== null} onOpenChange={(open) => !open && requestClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{target?.kind === "edit" ? `Edit ${target.bot.name}` : "New bot"}</DialogTitle>
          <DialogDescription>A bot works in one project and only with what you allow below.</DialogDescription>
        </DialogHeader>
        {target && (
          <BotEditorForm {...props} target={target} onDirtyChange={setDirty} onCancel={requestClose} onSaved={close} />
        )}
      </DialogContent>
      <AlertDialog open={confirmDiscard} onOpenChange={setConfirmDiscard}>
        <AlertDialogContent>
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

const READ_TOOLS = ["listFiles", "readFiles", "searchFiles"];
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
const toolOptions = (names: string[]) => names.map((value) => ({ value, label: TOOL_LABELS[value] ?? value }));

export const BotEditorForm = ({
  target,
  projects,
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
  const bot = target.kind === "edit" ? target.bot : undefined;

  const [initial] = useState(() => (bot ? formOfBot(bot, markOf(bot.mark)) : emptyForm(BOT_MARKS[0], defaultModel)));
  const [form, setForm] = useState(initial);
  const [projectId, setProjectId] = useState(bot?.projectId ?? (projects.length === 1 ? projects[0]._id : undefined));
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const patch = (changes: Partial<BotForm>) => {
    const next = { ...form, ...changes };
    setForm(next);
    onDirtyChange(Object.keys(changedFields(initial, next)).length > 0);
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    const fields = toFields(form);
    const invalid = projectId ? validateBot(fields) : "Pick a project";
    setError(invalid);
    if (invalid || !projectId) return;

    setSaving(true);
    try {
      if (bot) await updateBot({ botId: bot._id, ...changedFields(initial, form) });
      else await createBot({ projectId, ...fields });
      toast.success(bot ? `Saved ${fields.name}` : `Created ${fields.name}`);
      onSaved();
    } catch (caught) {
      setError(convexErrorMessage(caught, "Unable to save the bot"));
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
            onValueChange={(value) => {
              setProjectId(value as Id<"projects">);
              // Skills and connections belong to a project.
              patch({ skillKeys: [], connectionIds: [] });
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

      <Field>
        <FieldLabel>Model</FieldLabel>
        <AgentModelSelect
          value={form.model}
          // The picker's key ids are strings; the server checks them.
          onValueChange={(model) => patch({ model: model as BotForm["model"] })}
          triggerClassName="h-9 w-full border-input text-sm"
        />
      </Field>

      <FieldSet className="gap-2">
        <FieldLegend variant="label" className="mb-0">Allowed tools</FieldLegend>
        <FieldDescription>Nothing is ticked for you. The bot can do only what you tick.</FieldDescription>
        <CheckList
          heading="Read the project"
          options={toolOptions(READ_TOOLS)}
          picked={form.toolNames}
          onChange={(toolNames) => patch({ toolNames })}
        />
        <CheckList
          heading="Change files (includes the build check)"
          options={toolOptions([...BOT_TOOLS].filter((name) => !READ_TOOLS.includes(name)))}
          picked={form.toolNames}
          onChange={(toolNames) => patch({ toolNames })}
        />
      </FieldSet>

      {projectId && <ProjectPicks projectId={projectId} form={form} patch={patch} />}

      <FieldSet className="gap-2">
        <FieldLegend variant="label" className="mb-0">Credit limits</FieldLegend>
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
          {form.enabled ? "On: it can be run" : "Off: it can't be run"}
        </FieldLabel>
      </Field>

      {error && <FieldError>{error}</FieldError>}

      <DialogFooter>
        <Button type="button" variant="outline" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" disabled={saving}>
          {saving && <Spinner />}
          {bot ? "Save changes" : "Create bot"}
        </Button>
      </DialogFooter>
    </form>
  );
};

const CheckList = ({
  heading,
  options,
  picked,
  onChange,
}: {
  heading?: string;
  options: { value: string; label: string; note?: string }[];
  picked: string[];
  onChange: (picked: string[]) => void;
}) => (
  <div>
    {heading && <p className="mb-1.5 text-xs text-muted-foreground">{heading}</p>}
    <div className="grid gap-x-4 sm:grid-cols-2">
      {options.map(({ value, label, note }) => (
        <label key={value} className="flex min-w-0 cursor-pointer items-start gap-2.5 py-1.5 text-sm">
          <Checkbox
            className="mt-0.5"
            checked={picked.includes(value)}
            onCheckedChange={(on) => onChange(on === true ? [...picked, value] : picked.filter((name) => name !== value))}
          />
          <span className="min-w-0 break-words">
            {label}
            {note && <span className="block text-xs text-muted-foreground">{note}</span>}
          </span>
        </label>
      ))}
    </div>
  </div>
);

/**
 * The choices plus every pick that isn't one of them any more, so the owner can
 * untick it.
 */
const withStalePicks = (options: { value: string; label: string; note?: string }[], picked: string[]) => [
  ...options,
  ...picked
    .filter((value) => !options.some((option) => option.value === value))
    .map((value) => ({ value, label: "Removed item", note: "No longer in this project" })),
];

const ProjectPicks = ({
  projectId,
  form,
  patch,
}: {
  projectId: Id<"projects">;
  form: BotForm;
  patch: (changes: Partial<BotForm>) => void;
}) => {
  const skills = useProjectSkills(projectId);
  const connections = useProjectConnections(projectId);

  // What is off in the project grants a bot nothing, so it is listed only while ticked.
  const off = "Off in this project";
  const skillOptions = skills
    ?.filter((skill) => skill.enabled || form.skillKeys.includes(skill.key))
    .map((skill) => ({ value: skill.key, label: skill.name, note: skill.enabled ? undefined : off }));
  const connectionOptions = connections
    ?.filter((link) => link.enabled || form.connectionIds.includes(link._id))
    .map((link) => ({ value: link._id, label: link.connection.label, note: link.enabled ? undefined : off }));

  return (
    <>
      {(
        [
          ["Connections", connectionOptions, "connectionIds", "This project has no connections switched on."],
          ["Skills", skillOptions, "skillKeys", "This project has no skills switched on."],
        ] as const
      ).map(([title, options, key, none]) => (
        <FieldSet key={key} className="gap-1">
          <FieldLegend variant="label" className="mb-0">{title}</FieldLegend>
          {options === undefined ? (
            <Spinner />
          ) : options.length === 0 && form[key].length === 0 ? (
            <FieldDescription>{none}</FieldDescription>
          ) : (
            <CheckList
              options={withStalePicks(options, form[key])}
              picked={form[key]}
              // Ids come from the options; the server checks them.
              onChange={(picked) => patch({ [key]: picked } as Partial<BotForm>)}
            />
          )}
        </FieldSet>
      ))}
    </>
  );
};
