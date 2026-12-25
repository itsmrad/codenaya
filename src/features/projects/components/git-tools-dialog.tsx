"use client";

import { type ReactNode, useEffect, useId, useState } from "react";
import { formatDistanceToNow } from "date-fns";
import { ExternalLinkIcon, LoaderIcon, RefreshCwIcon, Undo2Icon } from "lucide-react";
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
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { SecurityScanDialog } from "@/features/security/components/security-scan-dialog";
import { useSecurityGate } from "@/features/security/hooks/use-security-gate";
import { cn } from "@/lib/utils";

import type { Doc, Id } from "../../../../convex/_generated/dataModel";
import type { BranchList, CommitDetails, CommitList, CommitRow, UnsentFiles } from "../git-tools";
import { type GithubAnswer, askGithub } from "../utils/ask-github";
import { GithubFileChanges } from "./github-file-changes";
import { GithubNotLinkedAlert } from "./github-not-linked-alert";

const CHANGE = { added: "Added", changed: "Changed", removed: "Deleted" } as const;

/** What one of our GitHub routes answers, asked again on `reload`. */
const useGithub = <T,>(url: string, json: object, fallback: string) => {
  const body = JSON.stringify(json);
  const [turn, setTurn] = useState(0);
  const [answer, setAnswer] = useState<GithubAnswer<T> | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    const load = async () => {
      const next = await askGithub<T>(url, JSON.parse(body) as object, fallback, controller.signal);
      if (!controller.signal.aborted) setAnswer(next);
    };
    void load();
    return () => controller.abort();
  }, [url, body, fallback, turn]);
  const reload = () => {
    setAnswer(null);
    setTurn((value) => value + 1);
  };
  return { answer, reload };
};

/** Loading and failure look the same in every tab. */
const Answered = <T,>({ answer, children }: { answer: GithubAnswer<T> | null; children: (data: T) => ReactNode }) => {
  if (!answer) {
    return (
      <p role="status" className="flex items-center gap-2 py-4 text-muted-foreground">
        <LoaderIcon aria-hidden="true" className="size-3.5 animate-spin motion-reduce:animate-none" />Loading from GitHub…
      </p>
    );
  }
  if (answer.data !== undefined) return children(answer.data);
  return answer.notLinked ? <GithubNotLinkedAlert description={answer.error} />
    : <Alert variant="destructive"><AlertDescription>{answer.error}</AlertDescription></Alert>;
};

const Refresh = ({ onClick }: { onClick: () => void }) => (
  <Button size="icon-sm" variant="ghost" aria-label="Refresh" title="Refresh" onClick={onClick}>
    <RefreshCwIcon aria-hidden="true" className="size-3.5" />
  </Button>
);

/** Asks before something replaces files here. */
const Confirm = ({ title, text, action, onConfirm, onClose }: {
  title: string;
  text: string;
  action: string;
  onConfirm: () => void;
  onClose: () => void;
}) => (
  <AlertDialog open onOpenChange={(open) => { if (!open) onClose(); }}>
    <AlertDialogContent>
      <AlertDialogHeader>
        <AlertDialogTitle className="break-words">{title}</AlertDialogTitle>
        <AlertDialogDescription>{text}</AlertDialogDescription>
      </AlertDialogHeader>
      <AlertDialogFooter>
        <AlertDialogCancel>Cancel</AlertDialogCancel>
        <AlertDialogAction onClick={onConfirm}>{action}</AlertDialogAction>
      </AlertDialogFooter>
    </AlertDialogContent>
  </AlertDialog>
);

interface TabProps {
  projectId: Id<"projects">;
  sync: NonNullable<Doc<"projects">["githubSync"]>;
  disabled: boolean;
  onClose: () => void;
}

const UnsentTab = ({ projectId, sync, disabled, onClose }: TabProps) => {
  const id = useId();
  const { answer, reload } = useGithub<UnsentFiles>("/api/github/changes", { projectId }, "Couldn't compare the files with GitHub.");
  // Everything is picked at first, as with "Push changes".
  const [left, setLeft] = useState<ReadonlySet<string>>(new Set());
  const [discarding, setDiscarding] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const gate = useSecurityGate(projectId);
  const waits = disabled || busy || gate.checking;

  const push = async (paths: string[] | undefined) => {
    setBusy(true);
    const result = await askGithub("/api/github/push", { projectId, paths }, "It isn't known whether the push started. Refresh before you try again.");
    setBusy(false);
    if (result.error !== undefined) {
      toast.error(result.error);
      return;
    }
    toast.success("Push started. Export shows when it is done.");
    onClose();
  };
  const discard = async (path: string) => {
    setBusy(true);
    const result = await askGithub("/api/github/changes", { projectId, discard: path }, "Couldn't put the file back.");
    setBusy(false);
    if (result.error !== undefined) toast.error(result.error);
    else toast.success("File put back. A checkpoint was saved first.");
    reload();
  };

  return (
    <Answered answer={answer}>
      {({ files, total }) => {
        const picked = files.filter(({ path }) => !left.has(path)).map(({ path }) => path);
        const all = picked.length === total;
        if (total === 0) {
          return <div className="flex items-center justify-between gap-2"><p>Every file here is on GitHub.</p><Refresh onClick={reload} /></div>;
        }
        return (
          <div className="space-y-3">
            <div className="flex items-center gap-2">
              <Checkbox id={`${id}all`} disabled={waits}
                checked={picked.length === files.length ? true : picked.length === 0 ? false : "indeterminate"}
                onCheckedChange={(checked) => setLeft(new Set(checked === true ? [] : files.map(({ path }) => path)))} />
              <Label htmlFor={`${id}all`} className="flex-1 text-xs">{picked.length} of {total} changed {total === 1 ? "file" : "files"} picked</Label>
              <Refresh onClick={reload} />
            </div>
            <ul aria-label="Files that aren't on GitHub yet" className="space-y-0.5">
              {files.map(({ path, change }, index) => (
                <li key={path} className="flex items-center gap-2 rounded-md px-2 py-1 hover:bg-accent/60">
                  <Checkbox id={`${id}${index}`} disabled={waits} checked={!left.has(path)}
                    onCheckedChange={(checked) => {
                      const next = new Set(left);
                      if (checked === true) next.delete(path);
                      else next.add(path);
                      setLeft(next);
                    }} />
                  <Label htmlFor={`${id}${index}`} className="min-w-0 flex-1 text-xs font-normal">
                    <span className="min-w-0 flex-1 truncate font-mono" title={path}>{path}</span>
                    <span className={cn("shrink-0", change === "removed" ? "text-destructive" : "text-muted-foreground")}>{CHANGE[change]}</span>
                  </Label>
                  <Button size="icon-sm" variant="ghost" disabled={waits} aria-label={`Discard the changes in ${path}`} title="Discard changes"
                    onClick={() => setDiscarding(path)}>
                    <Undo2Icon aria-hidden="true" className="size-3.5" />
                  </Button>
                </li>
              ))}
            </ul>
            {total > files.length && <p className="text-muted-foreground">and {total - files.length} more. Push changes in Export sends every file.</p>}
            {sync.pullRequest ? (
              <p className="leading-relaxed text-muted-foreground">Pull request #{sync.pullRequest.number} is open, so all changes go there. Use Update pull request in Export.</p>
            ) : (
              <Button size="sm" disabled={waits || picked.length === 0} onClick={() => void gate.guard(() => push(all ? undefined : picked))}>
                {gate.checking ? "Checking for secrets…" : all ? "Push all files" : `Push ${picked.length} ${picked.length === 1 ? "file" : "files"}`}
              </Button>
            )}
            {disabled && <p role="status" className="text-muted-foreground">Wait until the agent or the sync is done.</p>}
            {discarding !== null && (
              <Confirm title={`Discard the changes in ${discarding}?`} action="Discard changes"
                text="The file goes back to the last version you sent to GitHub. A file you added here is deleted. A checkpoint is saved first, so you can undo this from the history."
                onConfirm={() => void discard(discarding)} onClose={() => setDiscarding(null)} />
            )}
            <SecurityScanDialog pending={gate.pending} onDismiss={gate.dismiss} />
          </div>
        );
      }}
    </Answered>
  );
};

const BranchesTab = ({ projectId, sync, disabled, onClose }: TabProps) => {
  const id = useId();
  const { answer, reload } = useGithub<BranchList>("/api/github/branches", { projectId }, "Couldn't load the branches.");
  const [name, setName] = useState("");
  const [switching, setSwitching] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const waits = disabled || busy;

  const change = async (action: "create" | "switch", branch: string) => {
    setBusy(true);
    setError(null);
    const result = await askGithub("/api/github/branches", { projectId, action, name: branch },
      "It isn't known whether this worked. Refresh before you try again.");
    setBusy(false);
    if (result.error !== undefined) {
      setError(result.error);
      return;
    }
    if (action === "switch") {
      toast.success(`Switching to ${branch}. Export shows when it is done.`);
      onClose();
      return;
    }
    toast.success(`Now on ${branch}`);
    setName("");
    reload();
  };

  return (
    <div className="space-y-5">
      <form className="space-y-2" onSubmit={(event) => {
        event.preventDefault();
        if (!waits && name.trim()) void change("create", name.trim());
      }}>
        <Label htmlFor={`${id}name`} className="text-xs">New branch</Label>
        <div className="flex gap-2">
          <Input id={`${id}name`} value={name} maxLength={255} autoComplete="off" spellCheck={false} placeholder="new-checkout"
            aria-describedby={`${id}hint`} className="min-w-0 flex-1" onChange={(event) => setName(event.target.value)} />
          <Button type="submit" variant="outline" disabled={waits || !name.trim()}>Create</Button>
        </div>
        <p id={`${id}hint`} className="leading-relaxed text-muted-foreground">
          Starts from the last version you sent. Your files stay as they are, and the next push goes to the new branch.
        </p>
      </form>
      {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
      <section aria-label="Branches" className="space-y-2">
        <div className="flex items-center justify-between gap-2"><h3 className="font-medium">Branches on GitHub</h3><Refresh onClick={reload} /></div>
        <Answered answer={answer}>
          {({ branches, truncated }) => (
            <>
              <ul className="space-y-0.5">
                {branches.map((branch) => (
                  <li key={branch} className="flex min-h-9 items-center gap-2 rounded-md px-2 py-0.5 hover:bg-accent/60">
                    <span className="min-w-0 flex-1 truncate font-mono" title={branch}>{branch}</span>
                    {branch === sync.branch ? <Badge variant="outline">Current</Badge> : (
                      <Button size="sm" variant="ghost" disabled={waits} aria-label={`Switch to ${branch}`} onClick={() => setSwitching(branch)}>Switch</Button>
                    )}
                  </li>
                ))}
              </ul>
              {truncated && <p className="text-muted-foreground">There are more branches on GitHub.</p>}
            </>
          )}
        </Answered>
      </section>
      {disabled && <p role="status" className="text-muted-foreground">Wait until the agent or the sync is done.</p>}
      {switching !== null && (
        <Confirm title={`Switch to ${switching}?`} action="Switch"
          text={`The files here become the ones on ${switching}. This only works once all your changes are on GitHub. A checkpoint is saved first.`}
          onConfirm={() => void change("switch", switching)} onClose={() => setSwitching(null)} />
      )}
    </div>
  );
};

const CommitChanges = ({ projectId, sha }: { projectId: Id<"projects">; sha: string }) => {
  const { answer } = useGithub<CommitDetails>("/api/github/commits", { projectId, sha }, "Couldn't load the commit.");
  return (
    <div className="space-y-2 px-2 pb-3">
      <Answered answer={answer}>
        {({ message, url, files, total }) => (
          <>
            {message.includes("\n") && <p className="whitespace-pre-wrap break-words leading-relaxed text-muted-foreground">{message}</p>}
            <a href={url} target="_blank" rel="noopener noreferrer"
              className="inline-flex items-center gap-1 underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
              Open on GitHub<ExternalLinkIcon aria-hidden="true" className="size-3" />
            </a>
            <GithubFileChanges files={files} total={total} />
          </>
        )}
      </Answered>
    </div>
  );
};

const Commit = ({ projectId, commit }: { projectId: Id<"projects">; commit: CommitRow }) => {
  // Asked for once it is opened, and kept.
  const [opened, setOpened] = useState(false);
  return (
    <li>
      <details onToggle={(event) => { if (event.currentTarget.open) setOpened(true); }}>
        <summary className="cursor-pointer rounded-md px-2 py-2 hover:bg-accent/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
          <span className="break-words font-medium">{commit.title}</span>
          <span className="mt-0.5 block text-muted-foreground">
            <span className="font-mono">{commit.sha.slice(0, 7)}</span> · {commit.author}
            {commit.at && ` · ${formatDistanceToNow(new Date(commit.at), { addSuffix: true })}`}
          </span>
        </summary>
        {opened && <CommitChanges projectId={projectId} sha={commit.sha} />}
      </details>
    </li>
  );
};

/** One page of commits; the button below it draws the next one. */
const Commits = ({ projectId, page }: { projectId: Id<"projects">; page: number }) => {
  const { answer } = useGithub<CommitList>("/api/github/commits", { projectId, page }, "Couldn't load the commits.");
  const [older, setOlder] = useState(false);
  return (
    <Answered answer={answer}>
      {({ commits, more }) => (
        <>
          <ul aria-label={page === 1 ? "Commits" : `Commits, page ${page}`} className="space-y-0.5">
            {commits.map((commit) => <Commit key={commit.sha} projectId={projectId} commit={commit} />)}
          </ul>
          {more && !older && <Button size="sm" variant="outline" className="mt-2" onClick={() => setOlder(true)}>Show older commits</Button>}
          {older && <Commits projectId={projectId} page={page + 1} />}
        </>
      )}
    </Answered>
  );
};

/** The linked repository: files that aren't on GitHub yet, branches, and commits. Full screen on phones. */
export const GitToolsDialog = (props: TabProps) => {
  const { projectId, sync, onClose } = props;
  const panel = "min-h-0 overflow-y-auto p-4";
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="flex flex-col gap-0 overflow-hidden p-0 max-sm:h-dvh max-sm:max-w-none max-sm:rounded-none max-sm:border-0 sm:h-[min(80vh,680px)] sm:max-w-2xl">
        <DialogHeader className="border-b px-4 py-3 pr-12 text-left">
          <DialogTitle className="break-words text-base">{sync.repo}</DialogTitle>
          <DialogDescription className="break-words">On branch {sync.branch}</DialogDescription>
        </DialogHeader>
        <Tabs defaultValue="files" className="min-h-0 flex-1 text-xs">
          <TabsList className="mx-4 mt-3">
            <TabsTrigger value="files">Not pushed</TabsTrigger>
            <TabsTrigger value="branches">Branches</TabsTrigger>
            <TabsTrigger value="commits">Commits</TabsTrigger>
          </TabsList>
          <TabsContent value="files" className={panel}><UnsentTab {...props} /></TabsContent>
          <TabsContent value="branches" className={panel}><BranchesTab {...props} /></TabsContent>
          <TabsContent value="commits" className={panel}><Commits key={sync.branch} projectId={projectId} page={1} /></TabsContent>
        </Tabs>
      </DialogContent>
    </Dialog>
  );
};
