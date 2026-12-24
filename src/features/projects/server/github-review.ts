/**
 * Reads a pull request of the linked repository and acts on it, always as the
 * user's own GitHub account. GitHub decides what that account may do.
 */
import type { Octokit } from "octokit";

import type {
  MergeMethod,
  PullComment,
  PullRequestAction,
  PullRequestDetails,
  PullRequestView,
} from "../pull-request-review";
import { fileChanges, visibleText } from "../utils/github-files";
import type { GithubSync } from "./github-pull-request";
import { userError } from "./user-error";

const MAX_OPEN_LISTED = 30;
const MAX_COMMENTS = 50;
const MAX_REPLIES = 20;
const MAX_FILES = 100;
const MAX_BODY = 5_000;

const QUERY = `
query PullRequest($owner: String!, $repo: String!, $number: Int!, $one: Boolean!) {
  repository(owner: $owner, name: $repo) {
    mergeCommitAllowed squashMergeAllowed rebaseMergeAllowed viewerDefaultMergeMethod
    pullRequests(states: OPEN, first: ${MAX_OPEN_LISTED}, orderBy: { field: UPDATED_AT, direction: DESC }) {
      nodes { number title }
    }
    pullRequest(number: $number) @include(if: $one) {
      number title url bodyText state isDraft baseRefName headRefName headRefOid
      author { login } viewerDidAuthor changedFiles commits { totalCount }
      reviewDecision mergeStateStatus viewerCanEnableAutoMerge viewerCanDisableAutoMerge
      autoMergeRequest { mergeMethod }
      comments(last: ${MAX_COMMENTS}) { totalCount nodes { id author { login } bodyText createdAt } }
      reviews(last: ${MAX_COMMENTS}) { totalCount nodes { id author { login } bodyText state submittedAt } }
      reviewThreads(last: ${MAX_COMMENTS}) {
        totalCount
        nodes {
          id isResolved path line
          comments(first: ${MAX_REPLIES}) {
            totalCount
            nodes { id fullDatabaseId author { login } bodyText createdAt }
          }
        }
      }
    }
  }
}`;

type Author = { login: string } | null;
type List<T> = { totalCount: number; nodes: T[] };
interface CommentNode { id: string; author: Author; bodyText: string; createdAt: string }

interface PullRequestNode {
  number: number;
  title: string;
  url: string;
  bodyText: string;
  state: "OPEN" | "CLOSED" | "MERGED";
  isDraft: boolean;
  baseRefName: string;
  headRefName: string;
  headRefOid: string;
  author: Author;
  viewerDidAuthor: boolean;
  changedFiles: number;
  commits: { totalCount: number };
  reviewDecision: "APPROVED" | "CHANGES_REQUESTED" | "REVIEW_REQUIRED" | null;
  mergeStateStatus: string;
  viewerCanEnableAutoMerge: boolean;
  viewerCanDisableAutoMerge: boolean;
  autoMergeRequest: object | null;
  comments: List<CommentNode>;
  reviews: List<{ id: string; author: Author; bodyText: string; state: string; submittedAt: string | null }>;
  reviewThreads: List<{
    id: string;
    isResolved: boolean;
    path: string;
    line: number | null;
    comments: List<CommentNode & { fullDatabaseId: string | null }>;
  }>;
}

interface Answer {
  repository: {
    mergeCommitAllowed: boolean;
    squashMergeAllowed: boolean;
    rebaseMergeAllowed: boolean;
    viewerDefaultMergeMethod: "MERGE" | "SQUASH" | "REBASE";
    pullRequests: { nodes: { number: number; title: string }[] };
    pullRequest?: PullRequestNode | null;
  };
}

const MERGE_STATES: Record<string, PullRequestDetails["merge"]> = {
  CLEAN: "ready",
  HAS_HOOKS: "ready",
  UNSTABLE: "unstable",
  DIRTY: "conflicts",
  BEHIND: "behind",
  BLOCKED: "blocked",
};

/** A deleted account has no login. */
const login = (author: Author) => author?.login ?? "ghost";
const cut = (text: string) => {
  const visible = visibleText(text).trim();
  return visible.length > MAX_BODY ? `${visible.slice(0, MAX_BODY)}…` : visible;
};
const comment = ({ id, author, bodyText, createdAt }: CommentNode): PullComment => ({
  id,
  author: login(author),
  body: cut(bodyText),
  at: createdAt,
});

/**
 * Pull request `number`, else the one the project sent, else the one last
 * changed. `pull` is null when the repository has none open.
 */
export async function readPullRequest(
  octokit: Octokit,
  sync: GithubSync,
  number = sync.pullRequest?.number
): Promise<PullRequestView> {
  const [owner, repo] = sync.repo.split("/");
  const { repository } = await octokit.graphql<Answer>(QUERY, {
    owner,
    repo,
    number: number ?? 0,
    one: number !== undefined,
  });
  const open = repository.pullRequests.nodes.map((pull) => ({
    number: pull.number,
    title: visibleText(pull.title),
  }));
  const node = repository.pullRequest;
  if (!node) {
    return number === undefined && open.length > 0
      ? readPullRequest(octokit, sync, open[0].number)
      : { open, pull: null };
  }

  const { data: files } = await octokit.rest.pulls.listFiles({
    owner,
    repo,
    pull_number: node.number,
    per_page: MAX_FILES,
  });
  const allowed: MergeMethod[] = [
    ...(repository.mergeCommitAllowed ? ["merge" as const] : []),
    ...(repository.squashMergeAllowed ? ["squash" as const] : []),
    ...(repository.rebaseMergeAllowed ? ["rebase" as const] : []),
  ];
  const usual = repository.viewerDefaultMergeMethod.toLowerCase() as MergeMethod;

  const reviews = node.reviews.nodes.flatMap(({ id, author, bodyText, state, submittedAt }): PullComment[] => {
    const verdict =
      state === "APPROVED" ? "approved" : state === "CHANGES_REQUESTED" ? "changes_requested" : undefined;
    // The empty ones only carry comments on lines, which are listed on their own.
    if (!submittedAt || (!verdict && !bodyText.trim())) return [];
    return [{ id, author: login(author), body: cut(bodyText), at: submittedAt, verdict }];
  });

  return {
    open,
    pull: {
      number: node.number,
      title: visibleText(node.title),
      url: node.url,
      body: cut(node.bodyText),
      state: node.state === "OPEN" ? "open" : node.state === "MERGED" ? "merged" : "closed",
      base: node.baseRefName,
      branch: node.headRefName,
      headSha: node.headRefOid,
      author: login(node.author),
      byViewer: node.viewerDidAuthor,
      commits: node.commits.totalCount,
      changedFiles: node.changedFiles,
      review: node.reviewDecision && (node.reviewDecision.toLowerCase() as PullRequestDetails["review"]),
      merge: node.isDraft ? "draft" : MERGE_STATES[node.mergeStateStatus] ?? "checking",
      method: allowed.includes(usual) ? usual : allowed[0] ?? "merge",
      autoMerge: node.autoMergeRequest !== null,
      canChangeAutoMerge: node.autoMergeRequest ? node.viewerCanDisableAutoMerge : node.viewerCanEnableAutoMerge,
      comments: [...node.comments.nodes.map(comment), ...reviews].sort((a, b) => a.at.localeCompare(b.at)),
      threads: node.reviewThreads.nodes.map((thread) => ({
        id: thread.id,
        path: visibleText(thread.path),
        line: thread.line,
        resolved: thread.isResolved,
        replyTo: Number(thread.comments.nodes[0]?.fullDatabaseId) || null,
        comments: thread.comments.nodes.map(comment),
        more: thread.comments.totalCount > thread.comments.nodes.length,
      })),
      more: [node.comments, node.reviews, node.reviewThreads].some((list) => list.totalCount > list.nodes.length),
      files: fileChanges(files),
    },
  };
}

/** Does one thing to a pull request. Approving and merging name the commit the user saw. */
export async function actOnPullRequest(
  octokit: Octokit,
  { repo: slug }: GithubSync,
  number: number,
  action: PullRequestAction
) {
  const [owner, repo] = slug.split("/");
  const at = { owner, repo, pull_number: number };

  if (action.type === "comment") {
    if (action.replyTo) {
      await octokit.rest.pulls.createReplyForReviewComment({ ...at, comment_id: action.replyTo, body: action.body });
    } else {
      await octokit.rest.issues.createComment({ owner, repo, issue_number: number, body: action.body });
    }
    return;
  }

  const { data: pull } = await octokit.rest.pulls.get(at);
  if (action.type === "cancelAutoMerge") {
    await octokit.graphql(
      "mutation ($id: ID!) { disablePullRequestAutoMerge(input: { pullRequestId: $id }) { clientMutationId } }",
      { id: pull.node_id }
    );
    return;
  }

  if (pull.head.sha !== action.headSha || pull.base.ref !== action.base) {
    throw userError(`Pull request #${number} changed since you opened it. Look at it again first.`);
  }
  switch (action.type) {
    case "approve":
      await octokit.rest.pulls.createReview({ ...at, commit_id: action.headSha, event: "APPROVE" });
      return;
    case "merge":
      // `sha`: GitHub refuses when a commit was added since the check above.
      await octokit.rest.pulls.merge({ ...at, sha: action.headSha, merge_method: action.method });
      return;
    case "autoMerge":
      await octokit.graphql(
        `mutation ($id: ID!, $mergeMethod: PullRequestMergeMethod!, $sha: GitObjectID!) {
          enablePullRequestAutoMerge(input: { pullRequestId: $id, mergeMethod: $mergeMethod, expectedHeadOid: $sha }) { clientMutationId }
        }`,
        { id: pull.node_id, mergeMethod: action.method.toUpperCase(), sha: action.headSha }
      );
  }
}
