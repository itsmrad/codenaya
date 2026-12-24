export const DIFF_LINE_LIMIT = 400;

export type DiffLine = { kind: "same" | "add" | "del"; text: string };

/** "+12 −3", or "binary" / "too large" when the file has no line counts. */
export function changeDetail(change: {
  binary: boolean;
  tooLarge: boolean;
  additions?: number;
  deletions?: number;
  status: "added" | "modified" | "deleted";
}) {
  const status = change.status === "added" ? "Added" : change.status === "deleted" ? "Deleted" : "Modified";
  if (change.binary) return `${status} · binary`;
  if (change.tooLarge) return `${status} · too large`;
  return `${status} · +${change.additions ?? 0} −${change.deletions ?? 0}`;
}

/** Shared prefix and suffix stay; the middle is shown as removed then added. */
export function lineDiff(before: string, after: string): DiffLine[] {
  const left = before.split("\n");
  const right = after.split("\n");
  let start = 0;
  while (start < left.length && start < right.length && left[start] === right[start]) start++;
  let leftEnd = left.length;
  let rightEnd = right.length;
  while (leftEnd > start && rightEnd > start && left[leftEnd - 1] === right[rightEnd - 1]) {
    leftEnd--;
    rightEnd--;
  }
  return [
    ...left.slice(0, start).map((text) => ({ kind: "same" as const, text })),
    ...left.slice(start, leftEnd).map((text) => ({ kind: "del" as const, text })),
    ...right.slice(start, rightEnd).map((text) => ({ kind: "add" as const, text })),
    ...left.slice(leftEnd).map((text) => ({ kind: "same" as const, text })),
  ];
}

/** Long diffs keep the first lines and say they are cut. */
export function cutDiff(lines: DiffLine[], limit = DIFF_LINE_LIMIT) {
  if (lines.length <= limit) return { lines, cut: false };
  return { lines: lines.slice(0, limit), cut: true };
}
