"use client";

import { useId, useState } from "react";
import { useMutation } from "convex/react";
import { formatDistanceToNow } from "date-fns";
import { ExternalLinkIcon, FolderGit2Icon } from "lucide-react";
import { toast } from "sonner";

import { Alert, AlertDescription } from "@/components/ui/alert";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SecurityScanDialog } from "@/features/security/components/security-scan-dialog";
import { useSecurityGate } from "@/features/security/hooks/use-security-gate";
import { convexErrorMessage } from "@/lib/convex-error";

import { api } from "../../../../convex/_generated/api";
import type { Doc, Id } from "../../../../convex/_generated/dataModel";
import { GITHUB_SYNC_BRANCH } from "../constants";
import { askGithub } from "../utils/ask-github";
import { parseGithubRepo } from "../utils/github-repo";
import { GithubNotLinkedAlert } from "./github-not-linked-alert";

const UNKNOWN = "It isn't known whether this started. Look here again in a moment before you try again.";

const AddDialog = ({ projectId, onClose }: { projectId: Id<"projects">; onClose: () => void }) => {
  const id = useId();
  const [repo, setRepo] = useState("");
  // Follows the repository's name until it is typed in.
  const [typed, setTyped] = useState<string | null>(null);
  const [branch, setBranch] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ error: string; notLinked: boolean } | null>(null);
  const folder = typed ?? parseGithubRepo(repo)?.split("/")[1] ?? "";
  const waits = busy || !repo.trim() || !folder.trim();

  const add = async () => {
    setBusy(true);
    setError(null);
    const result = await askGithub("/api/github/folder", { projectId, add: { repo, folder, branch } }, UNKNOWN);
    setBusy(false);
    if (result.error !== undefined) {
      setError(result);
      return;
    }
    toast.success("Import started. Source control shows when it is done.");
    onClose();
  };

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Add a second repository</DialogTitle>
          <DialogDescription>
            Its files go into a new folder of this project. Changes in that folder are pushed back to it, and never to the project&apos;s own repository.
          </DialogDescription>
        </DialogHeader>
        <form id={`${id}form`} className="space-y-4" onSubmit={(event) => {
          event.preventDefault();
          if (!waits) void add();
        }}>
          <div className="space-y-2">
            <Label htmlFor={`${id}repo`}>Repository</Label>
            <Input id={`${id}repo`} value={repo} maxLength={500} autoComplete="off" spellCheck={false}
              placeholder="https://github.com/owner/name" onChange={(event) => setRepo(event.target.value)} />
          </div>
          <div className="space-y-2">
            <Label htmlFor={`${id}folder`}>Folder name</Label>
            <Input id={`${id}folder`} value={folder} maxLength={64} autoComplete="off" spellCheck={false}
              placeholder="api" onChange={(event) => setTyped(event.target.value)} />
          </div>
          <div className="space-y-2">
            <Label htmlFor={`${id}branch`}>Branch (optional)</Label>
            <Input id={`${id}branch`} value={branch} maxLength={255} autoComplete="off" spellCheck={false}
              placeholder="Default branch" onChange={(event) => setBranch(event.target.value)} />
          </div>
        </form>
        {error && (error.notLinked ? <GithubNotLinkedAlert description={error.error} />
          : <Alert variant="destructive"><AlertDescription>{error.error}</AlertDescription></Alert>)}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button type="submit" form={`${id}form`} disabled={waits}>{busy ? "Checking…" : "Add repository"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

const Linked = ({ projectId, linked, disabled }: {
  projectId: Id<"projects">;
  linked: NonNullable<Doc<"projects">["folderRepo"]>;
  disabled: boolean;
}) => {
  const { sync, path, ready } = linked;
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState(false);
  const gate = useSecurityGate(projectId);
  const remove = useMutation(api.folderRepo.remove);
  const waits = disabled || busy || gate.checking;

  const push = async (acknowledged: boolean) => {
    setBusy(true);
    const result = await askGithub("/api/github/folder", { projectId, acknowledged }, UNKNOWN);
    setBusy(false);
    if (result.error !== undefined) toast.error(result.error);
    else toast.success("Push started. Source control shows when it is done.");
  };
  const confirmRemove = async () => {
    setBusy(true);
    try {
      await remove({ projectId });
      toast.success("Second repository removed. A checkpoint was saved first.");
    } catch (error) {
      toast.error(convexErrorMessage(error, "Unable to remove the second repository"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-2">
      <p className="break-all font-mono">{path} · {sync.repo} · {sync.syncBranchSha ? GITHUB_SYNC_BRANCH : sync.branch}</p>
      {ready ? (
        <p className="text-muted-foreground">
          Last sync <span className="font-mono">{(sync.syncBranchSha ?? sync.lastSyncedSha).slice(0, 7)}</span> · {formatDistanceToNow(sync.syncBranchAt ?? sync.lastSyncedAt, { addSuffix: true })}
        </p>
      ) : (
        <p className="leading-relaxed text-muted-foreground">Not all files are here yet. If the import stopped, remove the repository and add it again.</p>
      )}
      {sync.syncBranchSha && (
        <p className="leading-relaxed text-muted-foreground">
          {sync.branch} changed on GitHub, so your changes are on {GITHUB_SYNC_BRANCH}.{" "}
          <a href={`https://github.com/${sync.repo}/compare/${sync.branch}...${GITHUB_SYNC_BRANCH}?expand=1`} target="_blank" rel="noopener noreferrer"
            className="inline-flex items-center gap-1 underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            Open on GitHub<ExternalLinkIcon aria-hidden="true" className="size-3" />
          </a>
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        {ready && (
          <Button size="sm" variant="outline" disabled={waits} onClick={() => void gate.guard(push)}>
            {gate.checking ? "Checking for secrets…" : "Push this folder"}
          </Button>
        )}
        <Button size="sm" variant="ghost" disabled={waits} onClick={() => setRemoving(true)}>Remove</Button>
      </div>
      <SecurityScanDialog pending={gate.pending} onDismiss={gate.dismiss} />
      <AlertDialog open={removing} onOpenChange={setRemoving}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle className="break-words">Remove {sync.repo} from this project?</AlertDialogTitle>
            <AlertDialogDescription>
              Its folder is deleted here, with changes you haven&apos;t pushed. Nothing changes on GitHub. A checkpoint is saved first. If you restore it later, the folder comes back as ordinary files of this project.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={() => void confirmRemove()}>Remove repository</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
};

/** The project's second repository, in one folder (ADR 0022), or the button that adds one. */
export const SecondRepository = ({ projectId, linked, disabled }: {
  projectId: Id<"projects">;
  linked: Doc<"projects">["folderRepo"];
  /** An agent or a sync is changing the files. */
  disabled: boolean;
}) => {
  const [adding, setAdding] = useState(false);
  return (
    <section aria-label="Second repository" className="space-y-2 border-t pt-3">
      <h3 className="flex items-center gap-2 font-medium"><FolderGit2Icon aria-hidden="true" className="size-3.5" />Second repository</h3>
      {linked ? <Linked projectId={projectId} linked={linked} disabled={disabled} /> : (
        <>
          <p className="leading-relaxed text-muted-foreground">Is part of your app in another repository? Bring it into a folder here.</p>
          <Button size="sm" variant="outline" disabled={disabled} onClick={() => setAdding(true)}>Add a second repository</Button>
        </>
      )}
      {adding && <AddDialog projectId={projectId} onClose={() => setAdding(false)} />}
    </section>
  );
};
