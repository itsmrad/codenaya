"use client";

import ky, { HTTPError } from "ky";
import { z } from "zod";
import { Fragment, useId, useRef, useState, type ClipboardEvent } from "react";
import { toast } from "sonner";
import { useForm } from "@tanstack/react-form";
import {
  EyeIcon,
  EyeOffIcon,
  LockIcon,
  PencilIcon,
  Trash2Icon,
} from "lucide-react";

import {
  MAX_ENV_VARS,
  classifyEnvKey,
  isValidEnvKey,
} from "@/features/integrations/env-keys";
import { publicNameLooksSecret, publicValueSecretRule } from "@/features/integrations/credential-guard";
import {
  useEnvVars,
  useSetPublicEnvVar,
} from "@/features/integrations/hooks/use-integrations";

import { SERVER_ROUTE_TIMEOUT_MS } from "@/lib/request-timeouts";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
} from "@/components/ui/field";

import { Id } from "../../../../convex/_generated/dataModel";

import { useProject } from "../hooks/use-projects";
import { missingEnvVarsMessage } from "../utils/import-notice";
import {
  emptySkipMessage,
  isMultiKeyEnvPaste,
  isMultilineEnvValue,
  parseEnvFile,
  planEnvPasteRows,
} from "./parse-env-file";
import {
  pasteSaveProgressMessage,
  retryAfterSeconds,
  waitForRetry,
} from "./env-paste-save";

const MASK = "••••••••";
const PUBLIC_NAME_WARNING = "This name looks like a secret, but its public prefix means it will be visible in the browser. Use a name without the prefix and store it as a secret.";
const PUBLIC_VALUE_WARNING = "This looks like a secret key and would be published in the browser bundle. Use a name without a public prefix.";

const formSchema = z.object({
  key: z
    .string()
    .trim()
    .refine(isValidEnvKey, "Use letters, digits and underscores only"),
  value: z.string().min(1, "Value is required"),
});

interface DraftRow {
  key: string;
  value: string;
}

/**
 * Settings dialog for a project's environment variables.
 *
 * Public variables (NEXT_PUBLIC_*, VITE_*, …) go straight to Convex. Secrets are
 * sealed server-side by `/api/env-vars` and are never sent back to the browser —
 * only their masked preview is shown. This is the only place values are entered.
 */
interface EnvVarsDialogProps {
  projectId: Id<"projects">;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export const EnvVarsDialog = ({ projectId, open, onOpenChange }: EnvVarsDialogProps) => {
  const warningIdBase = useId();
  const keyWarningId = `${warningIdBase}-key-warning`;
  const [revealed, setRevealed] = useState<Set<string>>(new Set());
  const [pasteField, setPasteField] = useState("");
  const [pasteNotice, setPasteNotice] = useState<string | null>(null);
  const [draftRows, setDraftRows] = useState<DraftRow[] | null>(null);
  const [savingPaste, setSavingPaste] = useState(false);
  const [saveProgress, setSaveProgress] = useState<string | null>(null);
  const [replacingIndex, setReplacingIndex] = useState<number | null>(null);
  const saveAbort = useRef(false);

  const project = useProject(projectId);
  const envVars = useEnvVars(open ? projectId : undefined);
  const missingNames = (project?.importInfo?.envVarNames ?? []).filter(
    (name) => !envVars?.some((envVar) => envVar.key === name),
  );
  const setPublicEnvVar = useSetPublicEnvVar();
  const existingKeys = new Set(envVars?.map((envVar) => envVar.key) ?? []);
  const plannedRows = draftRows ? planEnvPasteRows(draftRows, existingKeys) : [];
  const savableRows = plannedRows.filter((row) => !row.skipEmpty);
  const emptyCount = plannedRows.length - savableRows.length;
  const addedCount = savableRows.filter((row) => !row.replaces).length;
  const replacedCount = savableRows.filter((row) => row.replaces).length;
  const pasteBlocked =
    envVars === undefined ||
    savableRows.length === 0 ||
    savableRows.some((row) => row.nameError || publicSecretError(row.key, row.value)) ||
    (envVars.length + addedCount > MAX_ENV_VARS);

  const form = useForm({
    defaultValues: { key: "", value: "" },
    validators: {
      onSubmit: formSchema,
    },
    onSubmit: async ({ value }) => {
      const key = value.key.trim();
      try {
        if (classifyEnvKey(key) === "public" && publicValueSecretRule(value.value)) {
          toast.error(`This looks like a secret key. ${key} would be published in the browser bundle; use a name without a public prefix.`);
          return;
        }
        await saveOne(key, value.value);
        toast.success(`Saved ${key}`);
        form.reset();
      } catch (error) {
        toast.error(await saveErrorMessage(error, key));
      }
    },
  });

  const saveOne = async (key: string, value: string) => {
    if (classifyEnvKey(key) === "public") {
      await setPublicEnvVar({ projectId, key, value });
      return;
    }
    await ky.post("/api/env-vars", {
      json: { projectId, key, value },
      timeout: SERVER_ROUTE_TIMEOUT_MS,
    });
  };

  const applyPaste = (text: string, requireMulti: boolean) => {
    const entries = parseEnvFile(text);
    if (requireMulti && entries.length < 2) return false;
    if (entries.length === 0) {
      setPasteField(text);
      setPasteNotice("No keys found in that text.");
      return true;
    }
    setDraftRows(entries);
    setPasteField("");
    setPasteNotice(null);
    setReplacingIndex(null);
    form.reset();
    return true;
  };

  const handleFieldPaste = (event: ClipboardEvent<HTMLInputElement>) => {
    const text = event.clipboardData.getData("text");
    if (!isMultiKeyEnvPaste(text)) return;
    event.preventDefault();
    applyPaste(text, true);
  };

  const handlePasteFieldPaste = (event: ClipboardEvent<HTMLTextAreaElement>) => {
    event.preventDefault();
    applyPaste(event.clipboardData.getData("text"), false);
  };

  const updateDraft = (index: number, patch: Partial<DraftRow>) => {
    setDraftRows((rows) => rows?.map((row, i) => (i === index ? { ...row, ...patch } : row)) ?? null);
  };

  const removeDraft = (index: number) => {
    setDraftRows((rows) => {
      const next = rows?.filter((_, i) => i !== index) ?? [];
      return next.length > 0 ? next : null;
    });
  };

  const saveDraftRows = async () => {
    if (!draftRows || pasteBlocked) return;
    saveAbort.current = false;
    setSavingPaste(true);
    setSaveProgress(null);
    const queue = savableRows.map(({ key, value }) => ({ key, value }));
    const skipped = plannedRows.filter((row) => row.skipEmpty).map(({ key, value }) => ({ key, value }));
    const total = queue.length;
    let saved = 0;
    try {
      while (queue.length > 0) {
        if (saveAbort.current) return;
        const row = queue[0];
        try {
          await saveOne(row.key, row.value);
        } catch (error) {
          if (saveAbort.current) return;
          if (error instanceof HTTPError && error.response.status === 429) {
            const waitSeconds = retryAfterSeconds(error.response.headers.get("Retry-After"));
            setSaveProgress(pasteSaveProgressMessage(saved, total, waitSeconds));
            const finished = await waitForRetry(waitSeconds * 1000, () => saveAbort.current);
            if (!finished) return;
            setSaveProgress(null);
            continue;
          }
          setDraftRows([...queue, ...skipped]);
          toast.error(await saveErrorMessage(error, row.key));
          return;
        }
        if (saveAbort.current) return;
        queue.shift();
        saved += 1;
        setDraftRows(queue.length + skipped.length > 0 ? [...queue, ...skipped] : null);
      }
      toast.success(total === 1 ? `Saved ${savableRows[0].key}` : `Saved ${total} variables`);
    } finally {
      setSavingPaste(false);
      setSaveProgress(null);
    }
  };

  const toggleReveal = (key: string) => {
    setRevealed((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const handleDelete = async (key: string) => {
    try {
      // Through the route, which also stops previews still holding the value.
      await ky.delete("/api/env-vars", { json: { projectId, key }, timeout: SERVER_ROUTE_TIMEOUT_MS });
      toast.success(`Deleted ${key}`);
    } catch {
      toast.error(`Unable to delete ${key}`);
    }
  };

  // Opened from the preview toolbar or the command palette, so reset on close.
  const handleOpenChange = (isOpen: boolean) => {
    if (!isOpen) {
      saveAbort.current = true;
      form.reset();
      setRevealed(new Set());
      setPasteField("");
      setPasteNotice(null);
      setDraftRows(null);
      setSaveProgress(null);
      setReplacingIndex(null);
      setSavingPaste(false);
    }
    onOpenChange(isOpen);
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Environment Variables</DialogTitle>
          <DialogDescription>
            Keys starting with NEXT_PUBLIC_, VITE_ or PUBLIC_ are public. Anything
            else is encrypted and only available in the Cloud Sandbox. Restart the
            preview to apply changes.
          </DialogDescription>
        </DialogHeader>

        {envVars !== undefined && missingNames.length > 0 && (
          <div className="space-y-2">
            <p className="text-sm text-muted-foreground">
              {missingEnvVarsMessage(missingNames.length)}{" "}
              Select a name and enter its value to save it.
            </p>
            <div className="relative">
              <div
                tabIndex={0}
                role="region"
                aria-label="Detected environment variable names"
                className="max-h-56 overflow-y-auto divide-y rounded-md border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                {missingNames.map((name) => (
                  <div key={name} className="flex flex-wrap items-center gap-2 p-2 text-xs">
                    {/* <wbr> after each "_" so long names wrap at underscores, not mid-word. */}
                    <span className="min-w-0 flex-1 break-words font-mono">
                      {name.split("_").map((part, i) => (
                        <Fragment key={i}>
                          {i > 0 && (
                            <>
                              _<wbr />
                            </>
                          )}
                          {part}
                        </Fragment>
                      ))}
                    </span>
                    <Badge variant="outline">{classifyEnvKey(name) === "public" ? "Public" : "Secret"}</Badge>
                    <Button size="sm" variant="ghost" aria-label={`Set ${name}`} aria-describedby={publicNameLooksSecret(name) ? `${warningIdBase}-detected-${name}` : undefined} onClick={() => {
                      form.setFieldValue("key", name);
                      form.setFieldValue("value", "");
                      document.getElementById("env-var-value")?.focus();
                    }}>Set value</Button>
                    {publicNameLooksSecret(name) && (
                      <p id={`${warningIdBase}-detected-${name}`} role="note" className="w-full text-warning">
                        {PUBLIC_NAME_WARNING}
                      </p>
                    )}
                  </div>
                ))}
              </div>
              {/* shortcut: fade stays visible at the end of the scroll, drop it once a scroll-end hook exists. */}
              {missingNames.length > 4 && (
                <div
                  aria-hidden
                  className="pointer-events-none absolute inset-x-px bottom-px h-8 rounded-b-md bg-gradient-to-t from-background to-transparent"
                />
              )}
            </div>
          </div>
        )}

        <div className="max-h-64 overflow-y-auto rounded-md border border-border/50 divide-y divide-border/50">
          {envVars === undefined && (
            <p className="p-3 text-xs text-muted-foreground">Loading...</p>
          )}
          {envVars?.length === 0 && (
            <p className="p-3 text-xs text-muted-foreground">
              No environment variables yet.
            </p>
          )}
          {envVars?.map((envVar) => {
            const isPublic = envVar.visibility === "public";
            const isRevealed = revealed.has(envVar.key);

            return (
              <div
                key={envVar._id}
                className="flex items-center gap-2 px-3 py-2"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <span className="truncate font-mono text-xs font-medium">
                      {envVar.key}
                    </span>
                    <Badge variant={isPublic ? "outline" : "secondary"}>
                      {isPublic ? "Public" : "Secret"}
                    </Badge>
                  </div>
                  <p className="truncate font-mono text-xs text-muted-foreground">
                    {isPublic
                      ? isRevealed
                        ? envVar.value
                        : MASK
                      : envVar.maskedPreview}
                  </p>
                </div>
                {isPublic ? (
                  <Button
                    size="icon"
                    variant="ghost"
                    className="size-7"
                    title={isRevealed ? "Hide value" : "Reveal value"}
                    aria-label={`${isRevealed ? "Hide" : "Reveal"} ${envVar.key}`}
                    onClick={() => toggleReveal(envVar.key)}
                  >
                    {isRevealed ? (
                      <EyeOffIcon className="size-3.5" />
                    ) : (
                      <EyeIcon className="size-3.5" />
                    )}
                  </Button>
                ) : (
                  <span
                    className="flex size-7 items-center justify-center text-muted-foreground"
                    title="Encrypted. Secret values cannot be revealed."
                  >
                    <LockIcon className="size-3.5" />
                  </span>
                )}
                <Button
                  size="icon"
                  variant="ghost"
                  className="size-7"
                  title="Edit"
                  aria-label={`Edit ${envVar.key}`}
                  onClick={() => {
                    form.setFieldValue("key", envVar.key);
                    form.setFieldValue("value", envVar.value ?? "");
                  }}
                >
                  <PencilIcon className="size-3.5" />
                </Button>
                <Button
                  size="icon"
                  variant="ghost"
                  className="size-7 hover:text-destructive"
                  title="Delete"
                  aria-label={`Delete ${envVar.key}`}
                  onClick={() => handleDelete(envVar.key)}
                >
                  <Trash2Icon className="size-3.5" />
                </Button>
              </div>
            );
          })}
        </div>

        <Field>
          <FieldLabel htmlFor="env-var-paste">Paste a .env file</FieldLabel>
          <Textarea
            id="env-var-paste"
            value={pasteField}
            onChange={(e) => setPasteField(e.target.value)}
            onPaste={handlePasteFieldPaste}
            onBlur={() => {
              if (pasteField.trim()) applyPaste(pasteField, false);
            }}
            placeholder="KEY=value"
            className="min-h-20 font-mono"
            autoComplete="off"
            spellCheck={false}
          />
          <FieldDescription>
            Paste the whole file here, or into the name or value field. Nothing is saved until you confirm.
          </FieldDescription>
          {pasteNotice && (
            <p role="alert" className="text-sm text-destructive">{pasteNotice}</p>
          )}
        </Field>

        {draftRows && (
          <div className="space-y-2">
            <p className="text-sm">
              Check before saving.
              {addedCount > 0 && ` ${addedCount} will be added.`}
              {replacedCount > 0 && ` ${replacedCount} will replace an existing key.`}
            </p>
            {emptySkipMessage(emptyCount) && (
              <p className="text-sm text-muted-foreground">{emptySkipMessage(emptyCount)}</p>
            )}
            {saveProgress && (
              <p role="status" className="text-sm">{saveProgress}</p>
            )}
            {envVars !== undefined && envVars.length + addedCount > MAX_ENV_VARS && (
              <p role="alert" className="text-sm text-destructive">
                A project can have at most {MAX_ENV_VARS} variables.
              </p>
            )}
            <div
              role="region"
              aria-label="Variables to save"
              className="max-h-56 overflow-y-auto divide-y rounded-md border"
            >
              {plannedRows.map((row, index) => {
                const secretError = publicSecretError(row.key, row.value);
                return (
                  <div key={index} className="space-y-2 p-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <Input
                        value={draftRows[index]?.key ?? row.key}
                        onChange={(e) => updateDraft(index, { key: e.target.value })}
                        aria-label={`Name for row ${index + 1}`}
                        aria-invalid={Boolean(row.nameError)}
                        className="min-w-0 flex-1 font-mono"
                        autoComplete="off"
                      />
                      <Badge variant={row.replaces ? "secondary" : "outline"}>
                        {row.replaces ? "Will replace" : "Will be added"}
                      </Badge>
                      <Button
                        size="sm"
                        className="pointer-coarse:h-11"
                        variant="ghost"
                        aria-label={`Remove ${row.key || `row ${index + 1}`}`}
                        onClick={() => removeDraft(index)}
                      >
                        Remove
                      </Button>
                    </div>
                    {isMultilineEnvValue(row.value) && replacingIndex !== index ? (
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="text-xs text-muted-foreground">several lines</p>
                        <Button
                          size="sm"
                          className="pointer-coarse:h-11"
                          variant="ghost"
                          aria-label={`Replace value for ${row.key || `row ${index + 1}`}`}
                          onClick={() => {
                            setReplacingIndex(index);
                            updateDraft(index, { value: "" });
                          }}
                        >
                          Replace
                        </Button>
                      </div>
                    ) : (
                      <Input
                        type="password"
                        value={draftRows[index]?.value ?? row.value}
                        onChange={(e) => updateDraft(index, { value: e.target.value })}
                        aria-label={`Value for ${row.key || `row ${index + 1}`}`}
                        aria-invalid={Boolean(secretError)}
                        className="font-mono"
                        autoComplete="off"
                      />
                    )}
                    {row.skipEmpty && (
                      <p className="text-xs text-muted-foreground">No value; this key will be skipped unless you fill it in.</p>
                    )}
                    {row.nameError && (
                      <p role="alert" className="text-xs text-destructive">{row.nameError}</p>
                    )}
                    {secretError && (
                      <p role="alert" className="text-xs text-destructive">{secretError}</p>
                    )}
                    {publicNameLooksSecret(row.key) && (
                      <p role="note" className="text-xs text-warning">{PUBLIC_NAME_WARNING}</p>
                    )}
                  </div>
                );
              })}
            </div>
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                size="sm"
                className="pointer-coarse:h-11 flex-1"
                disabled={pasteBlocked || savingPaste}
                onClick={() => void saveDraftRows()}
              >
                {savingPaste ? "Saving..." : "Save variables"}
              </Button>
              <Button
                type="button"
                size="sm"
                className="pointer-coarse:h-11"
                variant="ghost"
                disabled={savingPaste}
                onClick={() => setDraftRows(null)}
              >
                Cancel
              </Button>
            </div>
          </div>
        )}

        <form
          onSubmit={(e) => {
            e.preventDefault();
            form.handleSubmit();
          }}
          className="space-y-3"
        >
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <form.Field name="key">
              {(field) => {
                const isInvalid =
                  field.state.meta.isTouched && !field.state.meta.isValid;
                const key = field.state.value.trim();

                return (
                  <Field data-invalid={isInvalid}>
                    <FieldLabel htmlFor="env-var-key">Key</FieldLabel>
                    <Input
                      id="env-var-key"
                      name={field.name}
                      value={field.state.value}
                      onBlur={field.handleBlur}
                      onChange={(e) => field.handleChange(e.target.value)}
                      onPaste={handleFieldPaste}
                      aria-invalid={isInvalid}
                      aria-describedby={publicNameLooksSecret(key) ? keyWarningId : undefined}
                      placeholder="NEXT_PUBLIC_API_URL"
                      className="font-mono"
                      autoComplete="off"
                    />
                    {publicNameLooksSecret(key) && (
                      <p id={keyWarningId} role="note" className="text-xs text-warning">
                        {PUBLIC_NAME_WARNING}
                      </p>
                    )}
                    {isInvalid ? (
                      <FieldError errors={field.state.meta.errors} />
                    ) : (
                      key && (
                        <FieldDescription>
                          Stored as{" "}
                          {classifyEnvKey(key) === "public"
                            ? "public"
                            : "encrypted secret"}
                        </FieldDescription>
                      )
                    )}
                  </Field>
                );
              }}
            </form.Field>
            <form.Field name="value">
              {(field) => {
                const isInvalid =
                  field.state.meta.isTouched && !field.state.meta.isValid;

                return (
                  <Field data-invalid={isInvalid}>
                    <FieldLabel htmlFor="env-var-value">Value</FieldLabel>
                    <Input
                      id="env-var-value"
                      name={field.name}
                      type="password"
                      value={field.state.value}
                      onBlur={field.handleBlur}
                      onChange={(e) => field.handleChange(e.target.value)}
                      onPaste={handleFieldPaste}
                      aria-invalid={isInvalid}
                      className="font-mono"
                      autoComplete="off"
                    />
                    {isInvalid && (
                      <FieldError errors={field.state.meta.errors} />
                    )}
                  </Field>
                );
              }}
            </form.Field>
          </div>
          <form.Subscribe
            selector={(state) => [state.canSubmit, state.isSubmitting]}
          >
            {([canSubmit, isSubmitting]) => (
              <Button
                type="submit"
                size="sm"
                className="pointer-coarse:h-11 w-full"
                disabled={!canSubmit || isSubmitting}
              >
                {isSubmitting ? "Saving..." : "Save Variable"}
              </Button>
            )}
          </form.Subscribe>
        </form>
      </DialogContent>
    </Dialog>
  );
};

function publicSecretError(key: string, value: string): string | undefined {
  return classifyEnvKey(key) === "public" && publicValueSecretRule(value)
    ? PUBLIC_VALUE_WARNING
    : undefined;
}

async function saveErrorMessage(error: unknown, key: string): Promise<string> {
  let message = `Unable to save ${key}`;
  if (error instanceof HTTPError) {
    const body = await error.response
      .json<{ error?: string }>()
      .catch(() => undefined);
    if (body?.error) message = body.error;
  }
  return message;
}
