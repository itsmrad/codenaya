const GITHUB_URL_PREFIX = "https://github.com/";
// GitHub's own limits: owners are letters, digits and hyphens (max 39), repos
// add dots and underscores (max 100). "." and ".." are not repo names.
const REPO_SLUG = /^[A-Za-z0-9-]{1,39}\/(?!\.\.?$)[A-Za-z0-9._-]{1,100}$/;

/**
 * Normalises `owner/repo` or a github.com URL (with or without its scheme) to
 * `owner/repo`, or returns null. URLs may point inside the repo
 * (`/tree/<ref>`, `/blob/...`) or carry a trailing `/`, `.git`, `?query` or
 * `#hash`; only owner and repo are kept (the ref is ignored for now). Strict on
 * the result: it is sent to the GitHub API and put into URLs.
 */
export const parseGithubRepo = (input: string): string | null => {
  let path = input.trim();
  // An owner has no dots, so this is never an `owner/repo`.
  if (/^(www\.)?github\.com\//i.test(path)) path = `https://${path}`;
  // Any scheme (https, ssh, git): only the host and path matter.
  if (/^[a-z][a-z\d+.-]*:/i.test(path)) {
    let url: URL;
    try {
      url = new URL(path);
    } catch {
      return null;
    }
    // Non-http schemes (ssh://) don't lowercase the host, so compare loosely.
    if (!/^(www\.)?github\.com$/i.test(url.hostname)) return null;
    path = url.pathname;
  }
  const [owner, repo = ""] = path.replace(/^\//, "").split("/");
  const slug = `${owner}/${repo.replace(/\.git$/, "")}`;
  return REPO_SLUG.test(slug) ? slug : null;
};

// GitHub's branch names follow git-check-ref-format: no spaces or ~^:?*[\,
// no "..", "@{", leading/trailing slash, trailing dot, or ".lock" / hidden parts.
const MAX_BRANCH_LENGTH = 255;

/**
 * A branch name safe to send to the GitHub API, or null. Callers still
 * `encodeURIComponent` it: a name may contain `/`.
 */
export const parseGithubBranch = (input: string): string | null => {
  const name = input.trim();
  if (!name || name.length > MAX_BRANCH_LENGTH || name === "@") return null;
  if (name.startsWith("/") || name.endsWith("/") || name.endsWith(".")) return null;
  if (name.includes("..") || name.includes("//") || name.includes("@{") || name.includes("\\")) {
    return null;
  }
  if (/[\u0000-\u0020\u007f ~^:?*\[]/.test(name)) return null;
  for (const part of name.split("/")) {
    if (!part || part.startsWith(".") || part.endsWith(".lock")) return null;
  }
  return name;
};

/**
 * Branch to send on import, or undefined so the job uses the default branch
 * with no extra GitHub check. `chosen` is the picker's value; omit it while
 * "Default branch" is still selected.
 */
export const importBranchToSend = (
  chosen: string | undefined,
  defaultBranch: string | undefined,
): string | undefined => {
  if (!chosen) return undefined;
  const parsed = parseGithubBranch(chosen);
  if (!parsed) return undefined;
  if (defaultBranch && parsed === defaultBranch) return undefined;
  return parsed;
};

/** The GitHub URL of a repo slug from `parseGithubRepo`. */
export const githubRepoUrl = (slug: string) => `${GITHUB_URL_PREFIX}${slug}`;

/** The "Open in Codenaya" deep link for a repo slug from `parseGithubRepo`. */
export const importPath = (slug: string) =>
  `/import?repo=${slug.split("/").map(encodeURIComponent).join("/")}`;
