import { FILE_WRITE_TOOLS, runWrittenPaths, type AgentStep } from "@/features/conversations/agent-steps";
import {
  IMPORT_SPECIFIER,
  localCandidates,
  RESOLVE_SUFFIXES,
  SOURCE_FILE,
  stripComments,
} from "@/features/sandbox-preview/utils/import-specifiers";

export const KINDS = ["page", "component", "data"] as const;
export type NodeKind = (typeof KINDS)[number];

export interface MapFile {
  path: string;
  kind: NodeKind;
}

export interface Edge {
  from: string;
  to: string;
}

/** A file, or a folder that stands for all files under it until it is opened. */
export interface MapNode extends MapFile {
  /** How deep it is inside folders the user opened. */
  depth: number;
  folder?: { files: number; open: boolean };
}

/** Above this many nodes, folders stay closed. */
export const NODE_LIMIT = 60;

const PAGE_FOLDERS = new Set(["pages", "routes", "views", "screens"]);
const ENTRY = /^src\/(?:App|main|index)\.[jt]sx?$|^App\.[jt]sx?$/;
const NEXT_PAGE = /(?:^|\/)app\/(?:.+\/)?(?:page|layout)\.[jt]sx?$/;
const NOT_THE_APP = /(?:^|\/)(?:\.[^/]*|__tests__\/.*|[^/]*\.(?:test|spec|stories|config|d)\.[^/]+)$/;

/** What a file is on the map, from its path alone; null for what is not part of the app's own code. */
export const kindOf = (path: string): NodeKind | null => {
  if (NOT_THE_APP.test(path)) return null;
  // Settings such as package.json stand at the root.
  if (path.endsWith(".json")) return path.includes("/") ? "data" : null;
  if (!SOURCE_FILE.test(path)) return null;
  if (ENTRY.test(path) || NEXT_PAGE.test(path)) return "page";
  if (!/x$/.test(path)) return "data";
  const nearest = path.split("/").slice(0, -1).filter((name) => PAGE_FOLDERS.has(name) || name === "components").at(-1);
  return nearest && nearest !== "components" ? "page" : "component";
};

/** Which project file imports which, by the names written in the code. Imports put together while the app runs are missed. */
export const importEdges = (files: { path: string; content: string }[], paths: ReadonlySet<string>): Edge[] =>
  files.flatMap(({ path: from, content }) => {
    if (!SOURCE_FILE.test(from)) return [];
    const targets = new Set<string>();
    for (const [, specifier] of stripComments(content).matchAll(IMPORT_SPECIFIER)) {
      const to = localCandidates(from, specifier)
        ?.flatMap((candidate) => RESOLVE_SUFFIXES.map((suffix) => candidate + suffix))
        .find((path) => paths.has(path));
      if (to && to !== from) targets.add(to);
    }
    return [...targets].map((to) => ({ from, to }));
  });

interface Folder {
  path: string;
  files: MapFile[];
  folders: Map<string, Folder>;
  /** Files under it, by kind. */
  counts: Record<NodeKind, number>;
}

const newFolder = (path: string): Folder =>
  ({ path, files: [], folders: new Map(), counts: { page: 0, component: 0, data: 0 } });

const treeOf = (files: MapFile[]) => {
  const root = newFolder("");
  for (const file of files) {
    let folder = root;
    folder.counts[file.kind]++;
    for (const name of file.path.split("/").slice(0, -1)) {
      let next = folder.folders.get(name);
      if (!next) folder.folders.set(name, (next = newFolder(folder.path ? `${folder.path}/${name}` : name)));
      folder = next;
      folder.counts[file.kind]++;
    }
    folder.files.push(file);
  }
  return root;
};

const sizeOf = (folder: Folder) => folder.files.length + folder.folders.size;

/** Opens the smallest folder again and again, while no more than `limit` nodes are left to show. */
const foldersThatFit = (root: Folder, limit: number) => {
  const open = new Set([root]);
  const closed = [...root.folders.values()];
  let shown = sizeOf(root);
  for (;;) {
    closed.sort((a, b) => sizeOf(a) - sizeOf(b));
    const next = closed[0];
    if (!next || shown - 1 + sizeOf(next) > limit) return open;
    closed.shift();
    closed.push(...next.folders.values());
    shown += sizeOf(next) - 1;
    open.add(next);
  }
};

const byPath = (a: { path: string }, b: { path: string }) => a.path.localeCompare(b.path, "en", { numeric: true });

/** The nodes to show, in order. `opened`: the folders the user opened; their files stay with them in one column. */
export const visibleNodes = (files: MapFile[], opened: ReadonlySet<string>, limit = NODE_LIMIT): MapNode[] => {
  const root = treeOf(files);
  const fits = foldersThatFit(root, limit);
  const nodes: MapNode[] = [];
  const show = (folder: Folder, depth: number, column?: NodeKind) => {
    for (const { path, kind } of folder.files.sort(byPath)) nodes.push({ path, kind: column ?? kind, depth });
    for (const inner of [...folder.folders.values()].sort(byPath)) {
      if (fits.has(inner)) {
        show(inner, depth, column);
        continue;
      }
      const kind = column ?? KINDS.reduce((most, next) => (inner.counts[next] > inner.counts[most] ? next : most));
      const open = opened.has(inner.path);
      nodes.push({ path: inner.path, kind, depth, folder: { files: KINDS.reduce((sum, next) => sum + inner.counts[next], 0), open } });
      if (open) show(inner, depth + 1, kind);
    }
  };
  show(root, 0);
  return nodes;
};

/** The node that stands for a path: its own, or the closed folder it is in. */
export const nodeFinder = (nodes: MapNode[]) => {
  const shown = new Set(nodes.filter(({ folder }) => !folder?.open).map(({ path }) => path));
  return (path: string) => {
    for (let at = path; at; at = at.slice(0, Math.max(0, at.lastIndexOf("/")))) if (shown.has(at)) return at;
    return undefined;
  };
};

/** The lines between the nodes: each pair once, and none within one node. */
export const visibleEdges = (edges: Edge[], nodeFor: (path: string) => string | undefined): Edge[] => {
  const lines = new Map<string, Edge>();
  for (const edge of edges) {
    const from = nodeFor(edge.from);
    const to = nodeFor(edge.to);
    if (from && to && from !== to) lines.set(`${from}\n${to}`, { from, to });
  }
  return [...lines.values()];
};

/** Weakest first: a node shows the strongest one of its files. */
const ACTIVITIES = ["read", "changed", "reading", "writing"] as const;
export type Activity = (typeof ACTIVITIES)[number];

/**
 * What the run does to each node: what its running step reads or writes, what
 * it changed so far, and what the latest step read, which is over in a moment.
 */
export const runActivity = (steps: AgentStep[], nodeFor: (path: string) => string | undefined) => {
  const activity = new Map<string, Activity>();
  const tools = steps.filter(({ kind }) => kind === "tool");
  const mark = (paths: string[], state: Activity) => {
    for (const path of paths) {
      const node = nodeFor(path);
      const now = node && activity.get(node);
      if (node && (!now || ACTIVITIES.indexOf(state) > ACTIVITIES.indexOf(now))) activity.set(node, state);
    }
  };
  for (const step of tools) {
    if (step.status === "error") continue;
    const running = step.status === "running";
    if (FILE_WRITE_TOOLS.has(step.tool ?? "")) mark(runWrittenPaths([{ ...step, status: "done" }]), running ? "writing" : "changed");
    else if (step.tool === "readFiles" && (running || step === tools.at(-1))) mark(step.targets ?? [], running ? "reading" : "read");
  }
  return activity;
};
