"use client";

import { useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { CREDIT_CAP_ERROR, isCreditCap } from "@/features/billing/credits";
import { convexErrorMessage } from "@/lib/convex-error";

import { useProject, useSetRunCreditLimit } from "../hooks/use-projects";
import type { Id } from "../../../../convex/_generated/dataModel";

/** The most credits one run in this project may use; empty for no limit. */
export const RunLimitForm = ({ projectId }: { projectId: Id<"projects"> }) => {
  const project = useProject(projectId);
  if (!project) return null;
  return <RunLimitEditor projectId={projectId} saved={project.runCreditLimit?.toString() ?? ""} />;
};

const RunLimitEditor = ({ projectId, saved }: { projectId: Id<"projects">; saved: string }) => {
  const setRunCreditLimit = useSetRunCreditLimit();
  const [draft, setDraft] = useState(saved);
  const [saving, setSaving] = useState(false);
  const value = draft.trim();
  const invalid = value !== "" && !isCreditCap(Number(value));

  const save = async () => {
    setSaving(true);
    try {
      await setRunCreditLimit({ id: projectId, ...(value ? { credits: Number(value) } : {}) });
      toast.success(value ? "Limit saved" : "Limit removed");
    } catch (error) {
      toast.error(convexErrorMessage(error, "Unable to save the limit"));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Field data-invalid={invalid}>
      <FieldLabel htmlFor="run-credit-limit">Credit limit for one run</FieldLabel>
      <div className="flex items-center gap-2">
        <Input
          id="run-credit-limit"
          type="number"
          inputMode="numeric"
          min={1}
          step={1}
          placeholder="No limit"
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          aria-invalid={invalid}
          aria-describedby="run-credit-limit-hint"
          className="w-36"
        />
        <Button size="sm" disabled={value === saved || invalid || saving} onClick={save}>
          {saving ? "Saving..." : "Save"}
        </Button>
      </div>
      <FieldDescription id="run-credit-limit-hint" className={invalid ? "text-destructive" : undefined}>
        {invalid
          ? `${CREDIT_CAP_ERROR}.`
          : "A run stops at about this many credits, its helpers included, and asks how to go on. Leave it empty for no limit. It doesn't count runs on your own key, and bots keep their own limit."}
      </FieldDescription>
    </Field>
  );
};
