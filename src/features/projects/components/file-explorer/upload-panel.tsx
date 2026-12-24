"use client";

import { useState } from "react";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Progress } from "@/components/ui/progress";

import type { ConflictChoice, UploadRow } from "../../hooks/use-file-upload";

export const UploadProgressPanel = ({
  rows,
  onCancel,
  onDismiss,
}: {
  rows: UploadRow[];
  onCancel: () => void;
  onDismiss: () => void;
}) => {
  const done = rows.filter((row) => row.state !== "waiting" && row.state !== "uploading").length;
  const running = done < rows.length;
  return (
    <div className="shrink-0 border-t border-border/40 p-2">
      <div className="mb-1 flex items-center justify-between gap-2">
        <p role="status" className="text-xs text-muted-foreground">
          {running ? `Uploading ${done} of ${rows.length}` : `Uploaded ${rows.filter((r) => r.state === "saved").length} of ${rows.length}`}
        </p>
        {running ? (
          <Button type="button" variant="ghost" size="sm" className="h-7" onClick={onCancel}>
            Cancel
          </Button>
        ) : (
          <Button type="button" variant="ghost" size="sm" className="h-7" onClick={onDismiss}>
            Dismiss
          </Button>
        )}
      </div>
      <Progress value={rows.length === 0 ? 0 : (done / rows.length) * 100} />
      <ul className="mt-1 max-h-24 overflow-y-auto text-xs">
        {rows.map((row) => (
          <li key={row.path} className="truncate text-muted-foreground">
            {row.path}
            {row.state === "failed" && row.detail ? ` — ${row.detail}` : ` — ${row.state}`}
          </li>
        ))}
      </ul>
    </div>
  );
};

export const UploadConflictDialog = ({
  name,
  canUndo,
  onChoose,
}: {
  name: string;
  canUndo: boolean;
  onChoose: (choice: ConflictChoice, all: boolean) => void;
}) => {
  const [all, setAll] = useState(false);
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onChoose("skip", false); }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="wrap-anywhere">A file named {name} already exists</DialogTitle>
          <DialogDescription>
            Replace it, keep both files, or skip this one.
            {!canUndo && " This project is too large to undo a replace."}
          </DialogDescription>
        </DialogHeader>
        <label className="flex items-center gap-2 text-sm">
          <Checkbox checked={all} onCheckedChange={(value) => setAll(value === true)} />
          Do the same for all
        </label>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onChoose("skip", all)}>
            Skip
          </Button>
          <Button type="button" variant="outline" onClick={() => onChoose("keepBoth", all)}>
            Keep both
          </Button>
          <Button type="button" onClick={() => onChoose("replace", all)}>
            Replace
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
