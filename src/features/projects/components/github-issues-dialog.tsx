"use client";

import { useEffect, useRef, useState } from "react";
import ky, { HTTPError } from "ky";
import { ExternalLinkIcon } from "lucide-react";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

import type { Id } from "../../../../convex/_generated/dataModel";
import { GITHUB_NOT_LINKED, NO_GITHUB_REPOSITORY } from "../constants";
import { type GithubIssueList, MAX_ISSUE_SEARCH_LENGTH } from "../utils/github-issues";
import { githubReplyMessage } from "../utils/github-reply";
import { parseGithubRepo } from "../utils/github-repo";
import { GithubNotLinkedAlert } from "./github-not-linked-alert";

const SEARCH_DELAY_MS = 400;

type Answer = { list: GithubIssueList; error?: undefined; code?: undefined } | { list?: undefined; error: string; code?: string };

const askGithub = async (
  json: { projectId: Id<"projects">; repo?: string; search?: string },
  signal: AbortSignal,
): Promise<Answer> => {
  try {
    return { list: await ky.post("/api/github/issues", { json, signal }).json<GithubIssueList>() };
  } catch (error) {
    if (!(error instanceof HTTPError)) return { error: "Couldn't load the issues. See if you are online, then try again." };
    // A proxy or a crash can answer with HTML.
    const body = await error.response.json<{ code?: string }>().catch(() => null);
    return {
      error: githubReplyMessage({
        status: error.response.status,
        body,
        retryAfter: error.response.headers.get("Retry-After"),
        fallback: "Couldn't load the issues.",
      }),
      code: body?.code,
    };
  }
};

const RepositoryForm = ({ reason, onChoose }: { reason?: string; onChoose: (repo: string) => void }) => {
  const [value, setValue] = useState("");
  const [invalid, setInvalid] = useState(false);
  return (
    <form
      className="space-y-3"
      onSubmit={(event) => {
        event.preventDefault();
        const repo = parseGithubRepo(value);
        if (repo) onChoose(repo);
        else setInvalid(true);
      }}
    >
      {reason && <p className="text-sm">{reason} Name the repository that has your issues.</p>}
      <div className="space-y-2">
        <Label htmlFor="issues-repository">Repository</Label>
        <Input
          id="issues-repository"
          autoFocus
          placeholder="owner/name"
          autoCapitalize="none"
          autoComplete="off"
          spellCheck={false}
          value={value}
          aria-invalid={invalid}
          aria-describedby={invalid ? "issues-repository-error" : undefined}
          onChange={(event) => {
            setValue(event.target.value);
            setInvalid(false);
          }}
        />
        {invalid && (
          <p id="issues-repository-error" role="alert" className="text-sm text-destructive">
            Enter a GitHub repository like owner/name, or its address.
          </p>
        )}
      </div>
      <Button type="submit">Show issues</Button>
    </form>
  );
};

/** Mounted while the dialog is open, so each opening loads the list again. */
const IssuePicker = ({ projectId, repo, onRepoChange, onPick }: {
  projectId: Id<"projects">;
  /** Chosen here instead of the linked repository. */
  repo?: string;
  onRepoChange: (repo: string) => void;
  onPick: (request: string) => void;
}) => {
  const [search, setSearch] = useState("");
  const [choosing, setChoosing] = useState(false);
  // Null while loading.
  const [answer, setAnswer] = useState<Answer | null>(null);

  useEffect(() => {
    if (answer) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      const next = await askGithub({ projectId, repo, search: search || undefined }, controller.signal);
      if (!controller.signal.aborted) setAnswer(next);
    }, search ? SEARCH_DELAY_MS : 0);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [answer, projectId, repo, search]);

  if (choosing || answer?.code === NO_GITHUB_REPOSITORY) {
    return (
      <RepositoryForm
        reason={choosing ? undefined : answer?.error}
        onChoose={(chosen) => {
          onRepoChange(chosen);
          setSearch("");
          setChoosing(false);
          setAnswer(null);
        }}
      />
    );
  }

  const list = answer?.list;
  const status = () => {
    if (!answer) return "Loading open issues…";
    if (!list) return "";
    if (list.issues.length) {
      return list.more ? `The newest open issues in ${list.repo}. Search to find others.` : `Open issues in ${list.repo}`;
    }
    if (search.trim()) return `No open issue in ${list.repo} has these words.`;
    return list.more
      ? `The newest entries in ${list.repo} are all pull requests. Search to find an issue.`
      : `${list.repo} has no open issues.`;
  };

  return (
    <>
      <Input
        type="search"
        aria-label="Search open issues"
        placeholder="Search open issues"
        maxLength={MAX_ISSUE_SEARCH_LENGTH}
        value={search}
        onChange={(event) => {
          setSearch(event.target.value);
          setAnswer(null);
        }}
      />
      {/* A fixed height, so the dialog doesn't jump while a search loads. */}
      <div className="h-80 max-h-[45dvh] min-w-0 overflow-y-auto">
        <p role="status" className="px-2 pb-2 text-sm text-muted-foreground [overflow-wrap:anywhere]">{status()}</p>
        {answer?.error !== undefined && (
          <div className="space-y-3">
            {answer.code === GITHUB_NOT_LINKED
              ? <GithubNotLinkedAlert description={answer.error} />
              : <Alert variant="destructive"><AlertDescription>{answer.error}</AlertDescription></Alert>}
            <Button variant="outline" size="sm" onClick={() => setAnswer(null)}>Try again</Button>
          </div>
        )}
        {list && list.issues.length > 0 && (
          <ul aria-label="Open issues">
            {list.issues.map((issue) => (
              <li key={issue.url} className="flex items-center gap-1 border-t">
                <button
                  type="button"
                  onClick={() => onPick(issue.request)}
                  className="min-h-12.5 min-w-0 flex-1 rounded-sm px-2 py-2 text-left outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                >
                  <span className="block text-sm font-medium [overflow-wrap:anywhere]">{issue.title}</span>
                  <span className="block text-xs text-muted-foreground [overflow-wrap:anywhere]">
                    {[`#${issue.number}`, ...issue.labels].join(" · ")}
                  </span>
                </button>
                <Button asChild variant="ghost" size="icon" className="size-11 shrink-0 text-muted-foreground focus-visible:ring-inset">
                  <a
                    href={issue.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label={`Open #${issue.number} in GitHub`}
                    title="Open in GitHub"
                  >
                    <ExternalLinkIcon aria-hidden="true" />
                  </a>
                </Button>
              </li>
            ))}
          </ul>
        )}
      </div>
      <Button variant="outline" size="sm" className="justify-self-start pointer-coarse:h-11" onClick={() => setChoosing(true)}>
        Use another repository
      </Button>
    </>
  );
};

/** Open issues on GitHub to start a chat with. `onPick` gets the message for the picked one, once the dialog has let go of focus. */
export const GithubIssuesDialog = ({ projectId, open, onOpenChange, onPick }: {
  projectId: Id<"projects">;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onPick: (request: string) => void;
}) => {
  // Kept while the project is open, so the repository is typed once.
  const [repo, setRepo] = useState<string>();
  const picked = useRef<string | null>(null);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="sm:max-w-xl"
        onCloseAutoFocus={(event) => {
          if (picked.current === null) return;
          event.preventDefault();
          onPick(picked.current);
          picked.current = null;
        }}
      >
        <DialogHeader>
          <DialogTitle>Start from a task</DialogTitle>
          <DialogDescription>
            Pick an open GitHub issue. Its text goes into the message box of a new chat, and nothing is sent until you press Send.
          </DialogDescription>
        </DialogHeader>
        <IssuePicker
          projectId={projectId}
          repo={repo}
          onRepoChange={setRepo}
          onPick={(request) => {
            picked.current = request;
            onOpenChange(false);
          }}
        />
      </DialogContent>
    </Dialog>
  );
};
