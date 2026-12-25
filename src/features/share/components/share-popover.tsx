"use client";

import dynamic from "next/dynamic";
import { useMemo, useState } from "react";
import { useMutation, useQueries, type RequestForQueries } from "convex/react";
import { CopyIcon } from "lucide-react";
import { toast } from "sonner";

import { PanelDialog, type PanelDialogState } from "@/components/panel-dialog";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import { Switch } from "@/components/ui/switch";
import { convexErrorMessage } from "@/lib/convex-error";
import { useProject } from "@/features/projects/hooks/use-projects";
import { SecurityScanDialog } from "@/features/security/components/security-scan-dialog";
import type { SecurityGateState } from "@/features/security/hooks/use-security-gate";

import type { AcceptedFindings, ShareFinding } from "../share-findings";
import { sharePath } from "../utils";
import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";

// Loads when the popover opens, for the first load budget.
const PublishSiteRow = dynamic(() => import("./publish-site").then((mod) => mod.PublishSiteRow), { ssr: false });

/**
 * What the scan dialog says for a refused save. `savedVersion`: the scan read the snapshot, not the current files.
 * Remix refuses a snapshot over 4 MiB (`copyCheckpointFiles`); one that is too large by its lines alone still copies.
 */
const reviewText = (tooLarge: boolean, snapshot: boolean, savedVersion: boolean) => ({
  ...(tooLarge ? { title: "Project too large to check" } : {}),
  description: [
    tooLarge
      ? `This project is too large to check for exposed keys, so look for them yourself first. ${snapshot
          ? "If you continue, the site is shared without a check. Visitors can’t Remix a saved version over 4 MB, but they can Remix a smaller one."
          : "If you continue, visitors can Remix it without a check for as long as it stays this large."}`
      : "This code may expose keys or data to anyone who gets a copy. Fix these before sharing it.",
    ...(savedVersion ? ["This link shares a saved version: after fixing the files, update the shared version too."] : []),
  ].join(" "),
});

/** Around the panel: a dialog that is opened from outside, or a popover under its own button. */
const ShareFrame = ({ inDialog, className, children, ...state }: PanelDialogState & { inDialog: boolean; className?: string; children: React.ReactNode }) =>
  inDialog ? <PanelDialog title="Share" {...state}>{children}</PanelDialog> : (
    <Popover {...state}>
      <PopoverTrigger asChild>
        <button type="button" aria-label="Share" title="Share" className={className}>Share</button>
      </PopoverTrigger>
      <PopoverContent className="w-80 max-w-[calc(100vw-1.5rem)]" align="end">{children}</PopoverContent>
    </Popover>
  );

/** Share only the running website, with owner-selected version and lifetime. `dialog`: see `ShareFrame`. */
export const SharePopover = ({ projectId, dialog, className }: { projectId: Id<"projects">; dialog?: PanelDialogState; className?: string }) => {
  const project = useProject(projectId);
  const revokeShareLink = useMutation(api.projects.revokeShareLink);
  const [mode, setMode] = useState<"snapshot" | "latest" | null>(null);
  const [chosenMinutes, setMinutes] = useState<0 | 15 | 30 | 60 | null>(null);
  const minutes = chosenMinutes ?? project?.shareKeepLiveMinutes ?? 0;
  const selectedMode = mode ?? project?.shareMode ?? "snapshot";
  const [refreshSnapshot, setRefreshSnapshot] = useState(false);
  const [saving, setSaving] = useState(false);
  const [review, setReview] = useState<SecurityGateState | null>(null);
  const [popoverOpen, setPopoverOpen] = useState(false);
  const { open, onOpenChange } = dialog ?? { open: popoverOpen, onOpenChange: setPopoverOpen };

  const token = project?.shareToken;
  // Only set client side: the token arrives with the live project query.
  const url = token ? new URL(sharePath(token), window.location.origin).toString() : null;

  const dirty = selectedMode !== (project?.shareMode ?? "snapshot") || minutes !== (project?.shareKeepLiveMinutes ?? 0) || refreshSnapshot;
  // The switch shows only the saved state: it never claims "on" before the link works.
  const enabled = project?.shareEnabled !== false;
  // Only while open: the query scans the shared files. `useQueries` returns a
  // failed check as an Error instead of throwing, so the link can still be turned off.
  const checking = open && Boolean(token) && enabled;
  const queries = useMemo(
    (): RequestForQueries => (checking ? { paused: { query: api.shareCheck.remixPaused, args: { projectId } } } : {}),
    [checking, projectId],
  );
  const remixPaused = useQueries(queries).paused as boolean | Error | undefined;
  const toggle = async (on: boolean) => {
    if (!token || saving) return;
    if (on) { await save(true); return; }
    setSaving(true);
    try { await revokeShareLink({ projectId }); }
    catch (error) { toast.error(convexErrorMessage(error, "Couldn't turn off the link")); }
    finally { setSaving(false); }
  };

  const save = async (enableOnly = false, accepted?: AcceptedFindings) => {
    setSaving(true);
    try {
      const response = await fetch("/api/share-link", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(enableOnly ? { projectId, enableOnly: true } : { projectId, mode: selectedMode, minutes, updateSnapshot: refreshSnapshot }),
          ...(accepted ? { acceptedFindings: accepted } : {}),
        }),
      });
      const result = await response.json();
      if (result.code === "secrets_found" || result.code === "scan_too_large") {
        const tooLarge = result.code === "scan_too_large";
        const findings: ShareFinding[] = result.findings;
        setReview({
          projectId, findings, failed: tooLarge,
          ...reviewText(tooLarge, (enableOnly ? project?.shareMode : selectedMode) === "snapshot", enableOnly && project?.shareMode === "snapshot"),
          // Only what was shown is accepted; anything newer opens the dialog again.
          proceed: () => save(enableOnly, {
            ids: [...new Set([...(accepted?.ids ?? []), ...findings.map(({ id }) => id)])],
            tooLarge: tooLarge || accepted?.tooLarge === true,
          }),
        });
        return;
      }
      if (!response.ok) { toast.error("Couldn't save the share link. Try again."); return; }
      if (!enableOnly) setRefreshSnapshot(false);
      if (result.status === "busy") toast.error("Preview is busy. Try again shortly.");
      else if (result.status === "error") toast.error("Couldn't start the preview. Try again.");
    } catch { toast.error("Couldn't save the share link. Try again."); }
    finally { setSaving(false); }
  };

  const copyLink = async () => {
    if (!url) return;
    try {
      await navigator.clipboard.writeText(url);
      toast.success("Link copied");
    } catch {
      toast.error("Couldn't copy the link");
    }
  };

  return (
    <ShareFrame inDialog={dialog !== undefined} open={open} onOpenChange={onOpenChange} className={className}>
      <div className="flex flex-col gap-4">
        <SecurityScanDialog pending={review} onDismiss={() => setReview(null)} />
        <label className="flex items-center justify-between gap-3 text-sm">
          <span>
            <span className="block font-medium">Anyone with the link can view</span>
            <span className="block text-xs text-muted-foreground">
              They see the running website and can copy its code with Remix. Chat and secret env vars are not shared.
            </span>
          </span>
          {token && <Switch
            checked={enabled}
            disabled={project === undefined || saving}
            aria-busy={saving}
            onCheckedChange={toggle}
            aria-label="Anyone with the link can view"
            title={saving ? "Saving…" : enabled ? "Turn off link" : "Turn on link"}
          />}
        </label>
        {remixPaused === true && (
          <Alert>
            <AlertTitle>Remix is paused</AlertTitle>
            <AlertDescription className="text-xs">
              The site still works, but visitors can’t copy its code until you review the security check.
              <Button
                size="sm"
                variant="outline"
                disabled={saving}
                onClick={() => void save(true)}
              >
                Review
              </Button>
            </AlertDescription>
          </Alert>
        )}
        {remixPaused instanceof Error && (
          <p className="text-xs text-muted-foreground">
            Security check unavailable. The site still works, but Remix may not.
          </p>
        )}
        <div className="flex flex-col gap-3">
          <label className="flex flex-col gap-1.5 text-xs font-medium">
            What to share
            <Select value={selectedMode} disabled={saving || !project} onValueChange={value => setMode(value as "snapshot" | "latest")}>
              <SelectTrigger aria-label="What to share" className="w-full font-normal"><SelectValue /></SelectTrigger>
              <SelectContent><SelectGroup>
                <SelectItem value="snapshot">This version (snapshot now)</SelectItem>
                <SelectItem value="latest">Always the latest saved version</SelectItem>
              </SelectGroup></SelectContent>
            </Select>
          </label>
          {token && selectedMode === "snapshot" && <Button variant="outline" size="sm" disabled={saving} onClick={() => setRefreshSnapshot(true)}>{refreshSnapshot ? "Shared version ready to update" : "Update shared version"}</Button>}
          <label className="flex flex-col gap-1.5 text-xs font-medium">
            How long it stays live
            <Select value={String(minutes)} disabled={saving || !project} onValueChange={value => setMinutes(Number(value) as 0 | 15 | 30 | 60)}>
              <SelectTrigger aria-label="How long it stays live" className="w-full font-normal"><SelectValue /></SelectTrigger>
              <SelectContent><SelectGroup>
                <SelectItem value="0">Start on visit (no time limit)</SelectItem>
                <SelectItem value="15">Keep it live for 15 min</SelectItem>
                <SelectItem value="30">Keep it live for 30 min</SelectItem>
                <SelectItem value="60">Keep it live for 1 hour</SelectItem>
              </SelectGroup></SelectContent>
            </Select>
          </label>
          <p className="text-xs text-muted-foreground">Links stay available until turned off. On-demand sites take ~30-60 s to start and stop after 10 min without visitors. Secret env vars aren’t included.</p>
        </div>
        {(!token || dirty) && <Button size="sm" disabled={saving} onClick={() => void save()}>{saving ? "Saving…" : token ? (enabled ? "Update link" : "Update and turn on link") : "Generate link"}</Button>}
        {url && (
          <div className="flex items-center gap-1.5">
            <input
              type="text"
              readOnly
              value={url}
              aria-label="Share link"
              className="flex-1 min-w-0 h-7 px-2 rounded-md bg-muted/50 border text-[11px] font-mono truncate select-all outline-none"
            />
            <Button size="sm" variant="outline" className="h-7 px-2 text-xs shrink-0" onClick={copyLink}>
              <CopyIcon aria-hidden className="size-3" />
              Copy
            </Button>
          </div>
        )}
        <Separator />
        <PublishSiteRow projectId={projectId} />
      </div>
    </ShareFrame>
  );
};
