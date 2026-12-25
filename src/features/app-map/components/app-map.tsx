"use client";

import { type ReactNode, useMemo, useState } from "react";
import { ChevronRightIcon } from "lucide-react";

import { Glyph } from "@/components/glyph/glyph";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { buildPathIndex } from "@/features/conversations/agent-steps";
import { useActiveRun } from "@/features/conversations/hooks/use-conversations";
import { useFiles } from "@/features/projects/hooks/use-files";
import { cn } from "@/lib/utils";

import type { Id } from "../../../../convex/_generated/dataModel";
import {
  importEdges,
  KINDS,
  kindOf,
  nodeFinder,
  runActivity,
  visibleEdges,
  visibleNodes,
  type Activity,
  type Edge,
  type MapNode,
  type NodeKind,
} from "../graph";
import { useSources } from "../use-sources";
import { FileOrigin } from "./file-origin";

const KIND_LABELS: Record<NodeKind, string> = { page: "Pages", component: "Components", data: "Data and logic" };
const ACTIVITY = {
  writing: { glyph: "writing", label: "Writing" },
  reading: { glyph: "reading", label: "Reading" },
  changed: { glyph: "done", label: "Changed" },
  read: { glyph: "reading", label: "Read" },
} as const satisfies Record<Activity, object>;

const NODE_WIDTH = 240;
const NODE_HEIGHT = 44;
const ROW = 54;
const COLUMN = NODE_WIDTH + 72;
const HEADING = 36;
const INDENT = 14;

const nameOf = (path: string) => path.slice(path.lastIndexOf("/") + 1);
const folderOf = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf("/")));
const filesText = (count: number) => `${count} ${count === 1 ? "file" : "files"}`;

type Placed = MapNode & { x: number; y: number };

/** From the importing file's side to the imported one's. */
const lineOf = (from: Placed, to: Placed) => {
  const y1 = from.y + NODE_HEIGHT / 2;
  const y2 = to.y + NODE_HEIGHT / 2;
  const right = (node: Placed) => node.x + NODE_WIDTH - node.depth * INDENT;
  if (from.kind === to.kind) {
    const bend = Math.max(right(from), right(to)) + Math.min(64, 20 + Math.abs(y2 - y1) / 8);
    return { d: `M${right(from)} ${y1}C${bend} ${y1} ${bend} ${y2} ${right(to)} ${y2}`, x: right(to), y: y2 };
  }
  return from.x < to.x
    ? { d: `M${right(from)} ${y1}C${right(from) + 44} ${y1} ${to.x - 44} ${y2} ${to.x} ${y2}`, x: to.x, y: y2 }
    : { d: `M${from.x} ${y1}C${from.x - 44} ${y1} ${right(to) + 44} ${y2} ${right(to)} ${y2}`, x: right(to), y: y2 };
};

interface ViewProps {
  columns: { kind: NodeKind; nodes: MapNode[] }[];
  edges: Edge[];
  activity: ReadonlyMap<string, Activity>;
  onPick: (node: MapNode) => void;
  /** The control that tells where a file came from; nothing for a folder. */
  originOf: (node: MapNode) => ReactNode;
}

const ActivityMark = ({ state }: { state: Activity | undefined }) => {
  if (!state) return null;
  const { glyph, label } = ACTIVITY[state];
  return <Glyph name={glyph} label={label} animate={state === "writing" || state === "reading"} className="shrink-0 text-foreground" />;
};

const FolderArrow = ({ open }: { open: boolean }) => (
  <ChevronRightIcon aria-hidden="true" className={cn("size-3.5 shrink-0 text-muted-foreground", open && "rotate-90")} />
);

const MapDrawing = ({ columns, edges, activity, onPick, originOf }: ViewProps) => {
  const [focused, setFocused] = useState<string | null>(null);
  const placed = new Map<string, Placed>();
  columns.forEach(({ nodes }, column) =>
    nodes.forEach((node, row) =>
      placed.set(node.path, { ...node, x: column * COLUMN + node.depth * INDENT, y: HEADING + row * ROW }),
    ),
  );
  const uses = new Map<string, number>();
  const usedBy = new Map<string, number>();
  const near = new Set<string>();
  const isStrong = ({ from, to }: Edge) => from === focused || to === focused;
  for (const { from, to } of edges) {
    uses.set(from, (uses.get(from) ?? 0) + 1);
    usedBy.set(to, (usedBy.get(to) ?? 0) + 1);
    if (isStrong({ from, to })) near.add(from).add(to);
  }
  const draw = ({ from, to }: Edge) => {
    const line = lineOf(placed.get(from)!, placed.get(to)!);
    return (
      <g key={`${from}\n${to}`}>
        <path d={line.d} fill="none" stroke="currentColor" />
        <circle cx={line.x} cy={line.y} r={2.5} fill="currentColor" />
      </g>
    );
  };
  const width = columns.length * COLUMN;
  const height = HEADING + Math.max(...columns.map(({ nodes }) => nodes.length)) * ROW;

  return (
    // Reached with Tab through its nodes, which scroll into view by themselves.
    <div className="min-h-0 flex-1 overflow-auto">
      <div className="relative m-4 md:m-6" style={{ width, height }}>
        <svg aria-hidden="true" width={width} height={height} className="absolute inset-0 overflow-visible text-foreground">
          {/* Faint as one group: many lines into one file would add up to a solid band. */}
          <g className={near.size > 0 ? "opacity-10" : "opacity-25"}>{edges.filter((edge) => !isStrong(edge)).map(draw)}</g>
          {edges.filter(isStrong).map(draw)}
        </svg>
        {columns.map(({ kind, nodes }, column) => (
          <section key={kind} aria-label={KIND_LABELS[kind]}>
            <h2 className="absolute top-0 text-[13px] font-semibold" style={{ left: column * COLUMN }}>
              {KIND_LABELS[kind]}
            </h2>
            <ul>
              {nodes.map((node) => {
                const { x, y } = placed.get(node.path)!;
                const state = activity.get(node.path);
                const folder = folderOf(node.path);
                return (
                  <li
                    key={node.path}
                    onPointerEnter={() => setFocused(node.path)}
                    onPointerLeave={() => setFocused(null)}
                    className={cn(
                      "absolute flex rounded-md border bg-card hover:border-foreground/40 motion-safe:transition-colors",
                      (near.has(node.path) || state) && "border-foreground/40",
                    )}
                    style={{ left: x, top: y, width: NODE_WIDTH - node.depth * INDENT, height: NODE_HEIGHT }}
                  >
                    <button
                      type="button"
                      title={node.path}
                      aria-expanded={node.folder?.open}
                      onClick={() => onPick(node)}
                      onFocus={() => setFocused(node.path)}
                      onBlur={() => setFocused(null)}
                      className="flex min-w-0 flex-1 items-center gap-2 rounded-md px-2.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      {node.folder && <FolderArrow open={node.folder.open} />}
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[13px] leading-4 font-medium">{nameOf(node.path)}</span>
                        <span className="block truncate text-xs leading-4 text-muted-foreground">
                          {node.folder ? filesText(node.folder.files) : folder || "Project folder"}
                        </span>
                      </span>
                      <span className="sr-only">
                        Imports {uses.get(node.path) ?? 0}, used by {usedBy.get(node.path) ?? 0}.
                      </span>
                      <ActivityMark state={state} />
                    </button>
                    {originOf(node)}
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
      </div>
    </div>
  );
};

const MapList = ({ columns, edges, activity, onPick, originOf }: ViewProps) => (
  <div className="min-h-0 flex-1 overflow-y-auto">
    <div className="mx-auto max-w-3xl space-y-8 p-4 md:p-6">
      {columns.map(({ kind, nodes }) => (
        <section key={kind} aria-label={KIND_LABELS[kind]}>
          <h2 className="pb-2 text-sm font-semibold">{KIND_LABELS[kind]}</h2>
          <ul className="divide-y border-y">
            {nodes.map((node) => {
              const imports = edges.filter(({ from }) => from === node.path).map(({ to }) => nameOf(to));
              const users = edges.filter(({ to }) => to === node.path).map(({ from }) => nameOf(from));
              return (
                <li key={node.path} className="py-2 text-[13px]" style={{ paddingLeft: node.depth * INDENT }}>
                  <div className="flex items-start">
                    <button
                      type="button"
                      aria-expanded={node.folder?.open}
                      onClick={() => onPick(node)}
                      className="flex min-h-7 min-w-0 flex-1 items-center gap-2 rounded-sm text-left outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring max-md:min-h-11"
                    >
                      {node.folder && <FolderArrow open={node.folder.open} />}
                      <span className="min-w-0 font-medium break-words [overflow-wrap:anywhere]">{node.path}</span>
                      {node.folder && <span className="shrink-0 text-muted-foreground">{filesText(node.folder.files)}</span>}
                      <ActivityMark state={activity.get(node.path)} />
                    </button>
                    {originOf(node)}
                  </div>
                  {imports.length > 0 && <p className="break-words text-muted-foreground">Imports {imports.join(", ")}</p>}
                  {users.length > 0 && <p className="break-words text-muted-foreground">Used by {users.join(", ")}</p>}
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  </div>
);

const Notice = ({ children }: { children: string }) => (
  <p className="m-auto max-w-sm p-6 text-center text-sm text-muted-foreground">{children}</p>
);

/** The project's pages, components and data files, and which imports which. */
export const AppMap = ({
  projectId,
  visible,
  onOpenFile,
  onShowChat,
}: {
  projectId: Id<"projects">;
  /** Reads and draws nothing while another view is in front; the opened folders stay. */
  visible: boolean;
  onOpenFile: (fileId: Id<"files">) => void;
  onShowChat: () => void;
}) => {
  const [view, setView] = useState<"map" | "list">("map");
  const [opened, setOpened] = useState<ReadonlySet<string>>(new Set());
  const rows = useFiles(projectId);
  const run = useActiveRun(visible ? projectId : null);
  const sources = useSources(projectId, visible, run === undefined ? undefined : run !== null);

  const project = useMemo(() => {
    const pathOf = buildPathIndex(rows ?? []);
    const ids = new Map<string, Id<"files">>();
    for (const row of rows ?? []) {
      const path = row.type === "file" && pathOf(row._id);
      if (path) ids.set(path, row._id);
    }
    // shortcut: reads every file again on each change of the file list; keep the edges per file if a large project feels slow.
    const edges = importEdges(
      (sources?.files ?? []).flatMap(({ id, content }) => {
        const path = pathOf(id);
        return path && kindOf(path) ? [{ path, content }] : [];
      }),
      new Set(ids.keys()),
    );
    const imported = new Set(edges.map(({ to }) => to));
    const files = [...ids.keys()].flatMap((path) => {
      const kind = kindOf(path);
      // A .json file is data of the app only if its code reads it.
      return kind && (!path.endsWith(".json") || imported.has(path)) ? [{ path, kind }] : [];
    });
    return { ids, edges, files };
  }, [rows, sources]);

  const graph = useMemo(() => {
    const nodes = visibleNodes(project.files, opened);
    const nodeFor = nodeFinder(nodes);
    return {
      nodeFor,
      edges: visibleEdges(project.edges, nodeFor),
      columns: KINDS.map((kind) => ({ kind, nodes: nodes.filter((node) => node.kind === kind) })).filter(({ nodes }) => nodes.length > 0),
    };
  }, [project, opened]);

  if (!visible) return null;

  const steps = run?.steps ?? [];
  const props: ViewProps = {
    columns: graph.columns,
    edges: graph.edges,
    activity: runActivity(steps, graph.nodeFor),
    originOf: ({ path, folder }) => {
      const fileId = folder ? undefined : project.ids.get(path);
      return fileId && <FileOrigin projectId={projectId} fileId={fileId} name={nameOf(path)} onShowChat={onShowChat} />;
    },
    onPick: ({ path, folder }) => {
      const fileId = project.ids.get(path);
      if (!folder) {
        if (fileId) onOpenFile(fileId);
        return;
      }
      setOpened((before) => {
        const next = new Set(before);
        if (!next.delete(path)) next.add(path);
        return next;
      });
    },
  };
  const note = !sources
    ? "Reading the imports…"
    : sources.lines
      ? "A line joins a file to one it imports, with a dot at the imported file. Files loaded in another way have no line."
      : sources.tooLarge
        ? "This project has too much text to read its imports, so there are no lines."
        : "The imports could not be read, so there are no lines. Open the Map again to retry.";

  return (
    <>
      {graph.columns.length > 0 && (
        <div className="flex shrink-0 items-center gap-3 border-b px-4 py-1.5 md:px-6">
          <div className="min-w-0 flex-1 text-xs text-muted-foreground">
            <p>{note}</p>
            {run && sources?.lines && <p>New files get their lines when the run ends.</p>}
            {steps.some(({ tool, targets = [] }) => tool === "delegateTasks" && targets.length > 1) && <p>Only the main agent&apos;s steps are marked, not those of its workers.</p>}
          </div>
          <ToggleGroup
            type="single"
            value={view}
            // Radix clears the value when the pressed item is clicked again; keep it.
            onValueChange={(next) => next && setView(next as typeof view)}
            aria-label="Show as"
          >
            <ToggleGroupItem value="map" className="h-8 px-3 text-[13px] max-md:h-11">Map</ToggleGroupItem>
            <ToggleGroupItem value="list" className="h-8 px-3 text-[13px] max-md:h-11">List</ToggleGroupItem>
          </ToggleGroup>
        </div>
      )}
      {!rows ? (
        <Notice>Loading the files…</Notice>
      ) : graph.columns.length === 0 ? (
        <Notice>No pages or components yet. They show up here as the agent writes them.</Notice>
      ) : view === "map" ? (
        <MapDrawing {...props} />
      ) : (
        <MapList {...props} />
      )}
    </>
  );
};
