/** What Clerk tells about one linked sign-in; a failed attempt to link stays in the list with its error. */
interface LinkedAccount {
  provider: string;
  verification: { status: string | null; error?: { code?: string } | null } | null;
}

const FAILURES: Record<string, string> = {
  oauth_access_denied:
    "GitHub didn't give Codenaya access. Try again and press the green Authorize button on GitHub.",
  external_account_exists:
    "That GitHub account belongs to another Codenaya account. Sign in with that one, or switch accounts on github.com and try again.",
};
const OTHER_FAILURE = "GitHub didn't finish connecting. Try again, and wait until you are back on this site.";

/** Whether GitHub is linked and, when the last attempt to link it failed, what to do about it. */
export const githubLink = (accounts: LinkedAccount[]): { connected: boolean; problem?: string } => {
  const github = accounts.filter(({ provider }) => provider === "github");
  if (github.some(({ verification }) => verification?.status === "verified")) return { connected: true };
  // An attempt that was only started, and left on GitHub's page, has no error.
  const error = github.findLast(({ verification }) => verification?.error)?.verification?.error;
  return error ? { connected: false, problem: FAILURES[error.code ?? ""] ?? OTHER_FAILURE } : { connected: false };
};
