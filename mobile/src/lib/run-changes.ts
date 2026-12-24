export const DIFF_LINE_LIMIT = 400;
export const LCS_CELL_LIMIT = 1_000_000;
const CONTEXT = 3;

export type DiffLine = { kind: "same" | "add" | "del"; text: string };
export type DiffRow = DiffLine | { kind: "skip"; label: string };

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

const blockDiff = (left: string[], right: string[]): DiffLine[] => [
  ...left.map((text) => ({ kind: "del" as const, text })),
  ...right.map((text) => ({ kind: "add" as const, text })),
];

/** Line-by-line LCS of the middle. Empty when both sides are empty. */
function lcsDiff(left: string[], right: string[]): DiffLine[] {
  const rows = left.length;
  const cols = right.length;
  const table = Array.from({ length: rows + 1 }, () => new Uint32Array(cols + 1));
  for (let i = rows - 1; i >= 0; i--) {
    for (let j = cols - 1; j >= 0; j--) {
      table[i][j] = left[i] === right[j] ? table[i + 1][j + 1] + 1 : Math.max(table[i + 1][j], table[i][j + 1]);
    }
  }
  const lines: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < rows && j < cols) {
    if (left[i] === right[j]) {
      lines.push({ kind: "same", text: left[i] });
      i++;
      j++;
    } else if (table[i + 1][j] >= table[i][j + 1]) {
      lines.push({ kind: "del", text: left[i] });
      i++;
    } else {
      lines.push({ kind: "add", text: right[j] });
      j++;
    }
  }
  while (i < rows) lines.push({ kind: "del", text: left[i++] });
  while (j < cols) lines.push({ kind: "add", text: right[j++] });
  return lines;
}

/** Shared prefix and suffix stay; the middle is an LCS, or one block past the size limit. */
export function lineDiff(before: string, after: string): { lines: DiffLine[]; block: boolean } {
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
  const midLeft = left.slice(start, leftEnd);
  const midRight = right.slice(start, rightEnd);
  const block = midLeft.length * midRight.length > LCS_CELL_LIMIT;
  return {
    block,
    lines: [
      ...left.slice(0, start).map((text) => ({ kind: "same" as const, text })),
      ...(block ? blockDiff(midLeft, midRight) : lcsDiff(midLeft, midRight)),
      ...left.slice(leftEnd).map((text) => ({ kind: "same" as const, text })),
    ],
  };
}

/** Keep 3 unchanged lines around each change; fold the rest into one skip row. */
export function collapseUnchanged(lines: DiffLine[], context = CONTEXT): DiffRow[] {
  const keep = lines.map(() => false);
  lines.forEach((line, index) => {
    if (line.kind === "same") return;
    for (let i = Math.max(0, index - context); i <= Math.min(lines.length - 1, index + context); i++) keep[i] = true;
  });
  const rows: DiffRow[] = [];
  for (let i = 0; i < lines.length; ) {
    if (keep[i]) {
      rows.push(lines[i]);
      i++;
      continue;
    }
    let end = i;
    while (end < lines.length && !keep[end]) end++;
    rows.push({ kind: "skip", label: `${end - i} unchanged lines` });
    i = end;
  }
  return rows;
}

/** Long diffs keep the first rows and say they are cut. */
export function cutDiff(lines: DiffRow[], limit = DIFF_LINE_LIMIT) {
  if (lines.length <= limit) return { lines, cut: false };
  return { lines: lines.slice(0, limit), cut: true };
}
