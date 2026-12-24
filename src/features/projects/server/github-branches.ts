import { parseGithubBranch } from "../utils/github-repo";

const GITHUB_HEADERS = { Accept: "application/vnd.github+json" };
// shortcut: three pages of 100, enough for the import picker; paginate further if a repo has more.
const MAX_BRANCH_PAGES = 3;
const BRANCH_PAGE_SIZE = 100;

const githubHeaders = (token: string | null) => ({
  ...GITHUB_HEADERS,
  ...(token && { Authorization: `Bearer ${token}` }),
});

const repoPath = (owner: string, repo: string) =>
  `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;

export type GithubBranchList = {
  defaultBranch: string;
  branches: string[];
  /** True when GitHub has more branches than the three listed pages. */
  truncated: boolean;
};

/**
 * Default branch and branch names for the import picker. Same access as import:
 * the user's token when GitHub is linked, otherwise an unauthenticated read.
 */
export async function listGithubBranches(
  owner: string,
  repo: string,
  token: string | null,
): Promise<GithubBranchList | null> {
  const repoRes = await fetch(`https://api.github.com${repoPath(owner, repo)}`, {
    headers: githubHeaders(token),
    signal: AbortSignal.timeout(5000),
  });
  if (repoRes.status === 404) return null;
  if (!repoRes.ok) {
    throw new Error(`GitHub repository lookup failed: ${repoRes.status}`);
  }
  const repoData: { default_branch?: unknown } = await repoRes.json();
  const defaultBranch =
    typeof repoData.default_branch === "string" ? parseGithubBranch(repoData.default_branch) : null;
  if (!defaultBranch) return null;

  const branches: string[] = [];
  let truncated = false;
  for (let page = 1; page <= MAX_BRANCH_PAGES; page++) {
    const listRes = await fetch(
      `https://api.github.com${repoPath(owner, repo)}/branches?per_page=${BRANCH_PAGE_SIZE}&page=${page}`,
      { headers: githubHeaders(token), signal: AbortSignal.timeout(5000) },
    );
    if (!listRes.ok) {
      throw new Error(`GitHub branch list failed: ${listRes.status}`);
    }
    const pageData: unknown = await listRes.json();
    if (!Array.isArray(pageData) || pageData.length === 0) break;
    for (const entry of pageData) {
      const name =
        entry && typeof entry === "object" && "name" in entry && typeof entry.name === "string"
          ? parseGithubBranch(entry.name)
          : null;
      if (name && !branches.includes(name)) branches.push(name);
    }
    if (pageData.length < BRANCH_PAGE_SIZE) break;
    if (page === MAX_BRANCH_PAGES) truncated = true;
  }

  if (!branches.includes(defaultBranch)) branches.unshift(defaultBranch);
  return { defaultBranch, branches, truncated };
}

/** Whether `branch` is on the repo. `branch` must already have passed `parseGithubBranch`. */
export async function githubBranchExists(
  owner: string,
  repo: string,
  token: string | null,
  branch: string,
): Promise<boolean> {
  const res = await fetch(
    `https://api.github.com${repoPath(owner, repo)}/branches/${encodeURIComponent(branch)}`,
    { headers: githubHeaders(token), signal: AbortSignal.timeout(5000) },
  );
  if (res.status === 404) return false;
  if (!res.ok) {
    throw new Error(`GitHub branch lookup failed: ${res.status}`);
  }
  return true;
}
