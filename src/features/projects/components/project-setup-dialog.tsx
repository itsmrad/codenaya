"use client";

import { formatDistanceToNow } from "date-fns";
import { useState, type FormEvent } from "react";
import { toast } from "sonner";

import { buildCommand } from "@/features/sandbox-preview/utils/build-command";
import { STATIC_SERVE_COMMAND, bootPlan } from "@/features/sandbox-preview/utils/boot-plan";
import { appendHostFlag, detectFrameworkFromFiles } from "@/features/sandbox-preview/utils/dev-command";
import { buildFlatFileList } from "@/features/sandbox-preview/utils/file-tree";
import {
  MAX_SETUP_COMMAND_LENGTH,
  activeSetup,
  cleanSetup,
  setupKey,
  type ProjectSetup,
  type SetupCommands,
} from "@/features/sandbox-preview/utils/project-setup";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { convexErrorMessage } from "@/lib/convex-error";

import type { Doc, Id } from "../../../../convex/_generated/dataModel";
import { useProject, useUpdateProjectSettings } from "../hooks/use-projects";

const FIELDS = [
  { key: "installCommand", label: "Install", hint: null },
  { key: "devCommand", label: "Start", hint: "Must keep running and open a port." },
  { key: "buildCommand", label: "Build", hint: "Used when the agent checks that the app builds." },
  { key: "port", label: "Port", hint: "The port your app opens." },
] as const;

type Draft = Record<(typeof FIELDS)[number]["key"], string>;

/** What an empty field stands for. */
const automaticValues = (files: Doc<"files">[]): Draft => {
  const flatFiles = buildFlatFileList(files);
  const paths = flatFiles.map((file) => file.path);
  const framework = detectFrameworkFromFiles(flatFiles);
  return {
    installCommand: paths.includes("package.json") ? "npm install" : "Nothing to install",
    devCommand: bootPlan(paths) === "static" ? STATIC_SERVE_COMMAND : appendHostFlag("npm run dev", framework),
    buildCommand: framework ? buildCommand(framework, new Set(paths)) : "Not built",
    port: "Found automatically",
  };
};

const savedLine = ({ setBy, workedAt }: ProjectSetup) =>
  `${setBy === "agent" ? "Found and tested by the agent." : "Set by you."} ` +
  (workedAt ? `Last worked ${formatDistanceToNow(workedAt, { addSuffix: true })}.` : "Not started with these yet.");

/** The project's install, start and build commands and its port, for when the automatic ones don't fit. */
export const ProjectSetupDialog = ({
  projectId,
  files,
  open,
  onOpenChange,
}: {
  projectId: Id<"projects">;
  files: Doc<"files">[] | undefined;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) => {
  const project = useProject(projectId);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Install and start commands</DialogTitle>
          <DialogDescription>
            How the cloud sandbox runs this project, from its top folder. Leave a field empty to let
            Codenaya pick. The in-browser preview doesn&apos;t use these.
          </DialogDescription>
        </DialogHeader>
        {project && files && (
          <SetupForm
            projectId={projectId}
            saved={activeSetup(project.settings)}
            automatic={automaticValues(files)}
            onSaved={() => onOpenChange(false)}
          />
        )}
      </DialogContent>
    </Dialog>
  );
};

const SetupForm = ({
  projectId,
  saved,
  automatic,
  onSaved,
}: {
  projectId: Id<"projects">;
  saved: ProjectSetup | undefined;
  automatic: Draft;
  onSaved: () => void;
}) => {
  const updateSettings = useUpdateProjectSettings();
  const [draft, setDraft] = useState<Draft>({
    installCommand: saved?.installCommand ?? "",
    devCommand: saved?.devCommand ?? "",
    buildCommand: saved?.buildCommand ?? "",
    port: saved?.port?.toString() ?? "",
  });
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const cleaned = cleanSetup({ ...draft, port: draft.port.trim() ? Number(draft.port) : undefined });
  const changed = "error" in cleaned || setupKey(cleaned.setup) !== setupKey(saved ?? {});

  // The preview restarts by itself when the saved commands change.
  const save = async (settings: SetupCommands) => {
    setSaving(true);
    setError(null);
    try {
      await updateSettings({ id: projectId, settings });
      toast.success("Commands saved");
      onSaved();
    } catch (failure) {
      setError(convexErrorMessage(failure, "Unable to save the commands"));
    } finally {
      setSaving(false);
    }
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if ("error" in cleaned) setError(cleaned.error);
    else void save(cleaned.setup);
  };

  return (
    <form onSubmit={submit} className="flex flex-col gap-5">
      {FIELDS.map(({ key, label, hint }) => (
        <Field key={key}>
          <FieldLabel htmlFor={`setup-${key}`}>{label}</FieldLabel>
          <Input
            id={`setup-${key}`}
            value={draft[key]}
            onChange={(event) => setDraft((prev) => ({ ...prev, [key]: event.target.value }))}
            placeholder={automatic[key]}
            maxLength={MAX_SETUP_COMMAND_LENGTH}
            inputMode={key === "port" ? "numeric" : undefined}
            aria-describedby={hint ? `setup-${key}-hint` : undefined}
            className="font-mono"
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
          />
          {hint && <FieldDescription id={`setup-${key}-hint`}>{hint}</FieldDescription>}
        </Field>
      ))}
      <p className="text-sm text-muted-foreground">
        {saved && `${savedLine(saved)} `}
        Keep keys and passwords out of the commands. Add them under Environment variables.
      </p>
      {error && <FieldError>{error}</FieldError>}
      <DialogFooter>
        {saved && (
          <Button type="button" variant="outline" disabled={saving} onClick={() => save({})}>
            Use automatic
          </Button>
        )}
        <Button type="submit" disabled={!changed || saving}>
          {saving ? "Saving..." : "Save and restart"}
        </Button>
      </DialogFooter>
    </form>
  );
};
