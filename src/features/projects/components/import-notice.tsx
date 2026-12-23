"use client";

import { useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { useProjectIntegrations } from "@/features/integrations/components/project-integrations-context";
import type { Doc } from "../../../../convex/_generated/dataModel";

const subscribe = () => () => {};

export function ImportNotice({ project, onAddVariables }: {
  project: Doc<"projects">;
  onAddVariables: () => void;
}) {
  const [dismissed, setDismissed] = useState(false);
  const { openIntegrations } = useProjectIntegrations();
  const storageKey = `import-notice:${project._id}`;
  const previouslyDismissed = useSyncExternalStore(subscribe, () => {
    try { return localStorage.getItem(storageKey) === "dismissed"; }
    catch { return false; }
  }, () => true);
  const names = project.importInfo?.envVarNames ?? [];
  const skipped = project.importInfo?.skippedFiles ?? [];
  const skippedCount = project.importInfo?.skippedCount ?? skipped.length;
  const failed = project.importStatus === "failed";
  const completed = project.importStatus === "completed" && (names.length > 0 || skippedCount > 0);
  if (dismissed || previouslyDismissed || (!failed && !completed)) return null;
  const dismiss = () => {
    setDismissed(true);
    try { localStorage.setItem(storageKey, "dismissed"); }
    catch { /* Still dismiss for this session when browser storage is unavailable. */ }
  };
  return (
    <div role={failed ? "alert" : "status"} className="flex flex-wrap items-center gap-2 rounded-md border bg-muted/30 p-3 text-sm">
      <div className="min-w-0 flex-1 basis-64">
        {failed ? (
          <p>Import failed. {project.importError ?? "Something went wrong. Please import the repository again."}</p>
        ) : (
          <p>
            {project.importInfo?.source ? "Detected a project from another builder. " : "Project imported. "}
            {names.length > 0 && `This app expects ${names.length} environment ${names.length === 1 ? "variable" : "variables"}.`}
          </p>
        )}
        {completed && skippedCount > 0 && (
          <details>
            <summary className="cursor-pointer">
              {skippedCount === 1 ? "1 file was" : `${skippedCount} files were`} left out of the import.
            </summary>
            <ul className="max-h-32 overflow-y-auto break-all font-mono text-xs text-muted-foreground">
              {skipped.map((path) => <li key={path}>{path}</li>)}
              {skippedCount > skipped.length && <li>and {skippedCount - skipped.length} more</li>}
            </ul>
          </details>
        )}
      </div>
      {completed && names.length > 0 && (
        <Button size="sm" onClick={() => { onAddVariables(); dismiss(); }}>Add variables</Button>
      )}
      {completed && names.some((name) => name.includes("SUPABASE")) && (
        <Button size="sm" variant="outline" onClick={() => openIntegrations("supabase")}>Supabase integration</Button>
      )}
      <Link href="/docs#moving-projects" className="underline underline-offset-4">Import guide</Link>
      <Button size="sm" variant="ghost" onClick={dismiss}>Dismiss</Button>
    </div>
  );
}
