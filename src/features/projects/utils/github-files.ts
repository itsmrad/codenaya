/** One changed file of a commit or pull request, as GitHub lists it. */
export interface GithubFileChange {
  path: string;
  previousPath?: string;
  status: "added" | "modified" | "deleted";
  additions: number;
  deletions: number;
  /** The changed lines; null for a binary file or one too large to show. */
  patch: string | null;
}

const MAX_PATCH = 40_000;
const MAX_ALL_PATCHES = 400_000;

/** Without control and text-direction characters, which could disguise it. */
export const visibleText = (text: string) => text.replace(/[^\P{C}\n\t]/gu, "");

/** GitHub's file list, with its patches cut off once they get too large to send. */
export function fileChanges(
  files: {
    filename: string;
    previous_filename?: string;
    status?: string;
    additions?: number;
    deletions?: number;
    patch?: string;
  }[]
): GithubFileChange[] {
  let left = MAX_ALL_PATCHES;
  return files.map((file) => {
    const fits = file.patch !== undefined && file.patch.length <= Math.min(MAX_PATCH, left);
    if (fits) left -= file.patch!.length;
    return {
      path: visibleText(file.filename),
      previousPath: file.previous_filename && visibleText(file.previous_filename),
      status: file.status === "added" ? "added" : file.status === "removed" ? "deleted" : "modified",
      additions: file.additions ?? 0,
      deletions: file.deletions ?? 0,
      patch: fits ? visibleText(file.patch!) : null,
    };
  });
}
