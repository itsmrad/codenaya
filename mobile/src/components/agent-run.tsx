import { useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";
import Animated, { FadeIn, FadeOut, LinearTransition, useReducedMotion } from "react-native-reanimated";

import {
  BookOpen,
  CheckCircle2,
  ChevronRight,
  CircleAlert,
  CircleX,
  FilePen,
  FilePlus2,
  FileSearch,
  FileSymlink,
  FileX2,
  FolderOpen,
  FolderPlus,
  Globe,
  ImagePlus,
  KeyRound,
  Lightbulb,
  type LucideIcon,
  Plug,
  Terminal,
  Wrench,
} from "@/components/icons";
import { useConnectionLost } from "@/components/connection-banner";
import { monoLabel } from "@/components/grid";
import { fadeUp, staggerDelay } from "@/lib/motion";
import { type AgentStep, BUILD_VERIFIED, changedCount, closeOpenSteps, formatDuration, liveTodoProgress, type Todo, todoStateLabel, toolLabels, unfinishedLabel, unfinishedStep } from "@/lib/shared";
import { type Colors, font, useColors } from "@/lib/theme";

// ponytail: row merging is ported from the web's run-rows.ts, which the app
// can't bundle. The labels are shared (`toolLabels`); only the icons are here.

const TOOL_ICONS: Record<string, LucideIcon> = {
  searchFiles: FileSearch,
  readFiles: FileSearch,
  listFiles: FolderOpen,
  writeFiles: FilePlus2,
  createFiles: FilePlus2,
  createImage: ImagePlus,
  createFolder: FolderPlus,
  scaffoldViteApp: FolderPlus,
  scaffoldExpoApp: FolderPlus,
  updateFile: FilePen,
  editFile: FilePen,
  renameFile: FileSymlink,
  deleteFiles: FileX2,
  scrapeUrls: Globe,
  setEnvVar: KeyRound,
  setEnvVarFromRef: KeyRound,
  requestEnvVar: KeyRound,
  loadSkill: BookOpen,
  checkBuild: Terminal,
};

const toolMeta = (tool = "") => ({ icon: TOOL_ICONS[tool] ?? (tool.includes("__") ? Plug : Wrench), ...toolLabels(tool) });

const basename = (path: string) => path.split("/").pop() || path;

/** A row as rendered: one step, or several merged finished reads/lists. */
interface Row {
  key: string;
  step: AgentStep;
  targets: string[];
}

const toRows = (steps: AgentStep[]): Row[] => {
  const rows: Row[] = [];
  for (const step of steps) {
    const previous = rows.at(-1);
    const merge =
      previous &&
      previous.step.kind === step.kind &&
      // What the agent told the user stays apart from its reasoning, and each time it spoke.
      ((step.kind === "thinking" && !step.words && !previous.step.words) ||
        (previous.step.tool === step.tool &&
          toolMeta(step.tool).mergeable &&
          previous.step.status === "done" &&
          step.status === "done"));
    if (merge) {
      previous.targets = [...previous.targets, ...(step.targets ?? [])];
      if (step.kind === "thinking") {
        previous.step = {
          ...previous.step,
          text: [previous.step.text, step.text].filter(Boolean).join("\n\n"),
          endedAt: step.endedAt ?? previous.step.endedAt,
        };
      }
      continue;
    }
    rows.push({ key: step.id, step, targets: step.targets ?? [] });
  }
  return rows;
};

const rowLabel = (row: Row, live: boolean) => {
  const meta = toolMeta(row.step.tool);
  const unfinished = unfinishedStep(row.step);
  const verb = live
    ? meta.running
    : unfinished
      ? unfinishedLabel(unfinished, meta.running)
      : (row.step.tool === "checkBuild" && row.step.text) || meta.done;
  // Its targets are the tasks' own sentences: counted, not quoted.
  if (row.step.tool === "delegateTasks") return `${verb} ${row.targets.length} ${row.targets.length === 1 ? "task" : "tasks"}`;
  if (row.step.tool === "readFiles" && row.targets.length > 1) {
    return `${verb} ${row.targets.length} files`;
  }
  return verb;
};

/** What a live run is doing right now, e.g. "Creating page.tsx…". */
const liveStepLabel = (rows: Row[], todos: Todo[]) => {
  const current = [...rows].reverse().find((row) => row.step.status === "running");
  const progress = liveTodoProgress(todos, current?.step.tool);
  if (progress) return progress;
  return current
    ? `${rowLabel(current, true)}${current.targets[0] && current.step.tool !== "delegateTasks" ? ` ${basename(current.targets[0])}` : ""}…`
    : "Thinking…";
};

/** A live run's orange dot, pulsing in a soft halo. Reduced motion holds it still. */
function LiveDot({ c }: { c: Colors }) {
  const reduceMotion = useReducedMotion();
  return (
    <View style={styles.dotWrap}>
      <Animated.View
        style={[
          styles.halo,
          { backgroundColor: c.brand },
          !reduceMotion && {
            animationName: { "0%": { opacity: 0.35, transform: [{ scale: 0.6 }] }, "100%": { opacity: 0, transform: [{ scale: 1.6 }] } },
            animationDuration: "1.4s",
            animationIterationCount: "infinite",
            animationTimingFunction: "ease-out",
          },
        ]}
      />
      <View style={[styles.dot, { backgroundColor: c.brand }]} />
    </View>
  );
}

/**
 * The live step label. The web sweeps a shimmer across it; without a gradient
 * text library a soft pulse at the same pace stands in.
 */
function LiveLabel({ text, c }: { text: string; c: Colors }) {
  const reconnecting = useConnectionLost();
  const reduceMotion = useReducedMotion();
  return (
    <Animated.Text
      numberOfLines={1}
      style={[
        monoLabel,
        styles.flex,
        { color: reduceMotion ? c.mutedForeground : c.foreground },
        !reduceMotion && {
          animationName: { "0%": { opacity: 1 }, "50%": { opacity: 0.45 }, "100%": { opacity: 1 } },
          animationDuration: "1.4s",
          animationIterationCount: "infinite",
          animationTimingFunction: "linear",
        },
      ]}
    >
      {reconnecting ? "Reconnecting…" : text}
    </Animated.Text>
  );
}

/** A chevron that turns to point down when open, like the web's collapsible. */
function Chevron({ open, c, style }: { open: boolean; c: Colors; style?: object }) {
  return (
    <Animated.View
      style={[
        style,
        { transform: [{ rotate: open ? "90deg" : "0deg" }], transitionProperty: "transform", transitionDuration: 150 },
      ]}
    >
      <ChevronRight size={14} color={c.mutedForeground} />
    </Animated.View>
  );
}

/** Tools whose targets are project files: the row shows the path. */
const FILE_TOOLS = new Set(["readFiles", "writeFiles", "createFiles", "updateFile", "editFile", "renameFile", "deleteFiles", "createImage"]);

// Tailwind's purple, blue, amber, sky, yellow, teal and indigo 500s: they
// read on both themes, beside the theme's own green, orange and red.
const THOUGHT_TINT = "#8b5cf6";
const TINTS: Record<string, string> = {
  readFiles: "#3b82f6",
  listFiles: "#f59e0b",
  scrapeUrls: "#0ea5e9",
  setEnvVar: "#eab308",
  setEnvVarFromRef: "#eab308",
  loadSkill: "#14b8a6",
};

/** The icon's tint by what the step did: added green, edited orange, removed red, the rest their own colour. */
const toolTint = (tool = "", c: Colors) =>
  ["writeFiles", "createFiles", "createImage", "createFolder", "scaffoldViteApp", "scaffoldExpoApp"].includes(tool) ? c.success
  : ["updateFile", "editFile", "renameFile"].includes(tool) ? c.brandText
  : tool === "deleteFiles" ? c.destructive
  : (TINTS[tool] ?? (tool.includes("__") ? "#6366f1" : c.mutedForeground));

function ThinkingRow({ step, c }: { step: AgentStep; c: Colors }) {
  const [open, setOpen] = useState(false);
  return (
    <View>
      <Pressable style={styles.row} onPress={() => setOpen((value) => !value)}>
        <Lightbulb size={15} color={THOUGHT_TINT} />
        <Text style={[styles.rowText, { color: c.foreground }]}>
          {step.endedAt ? `Thought for ${formatDuration(step.endedAt - step.startedAt)}` : "Thought"}
        </Text>
        <Chevron open={open} c={c} />
      </Pressable>
      {open && (
        <Animated.View entering={FadeIn.duration(200)} style={[styles.thought, { borderColor: c.border }]}>
          <Text style={[styles.thoughtText, { color: c.mutedForeground }]}>{step.text}</Text>
        </Animated.View>
      )}
    </View>
  );
}

function StepRow({
  row,
  live,
  entryIndex,
  c,
  onOpenFile,
}: {
  row: Row;
  live: boolean;
  /** Position within the batch of rows that just arrived; unset for rows
   *  already there when the run mounted (history never animates). */
  entryIndex?: number;
  c: Colors;
  onOpenFile?: (path: string) => void;
}) {
  const [errorOpen, setErrorOpen] = useState(false);
  const entering = entryIndex === undefined ? undefined : fadeUp({ delay: staggerDelay(entryIndex, 60) });
  if (row.step.words) {
    return (
      <Animated.View entering={entering} style={[styles.step, { borderColor: c.border }]}>
        <Text style={[styles.words, { color: c.foreground }]}>{row.step.text}</Text>
      </Animated.View>
    );
  }
  if (row.step.kind === "thinking") {
    return row.step.text ? (
      <Animated.View entering={entering} style={[styles.step, { borderColor: c.border }]}>
        <ThinkingRow step={row.step} c={c} />
      </Animated.View>
    ) : null;
  }

  const meta = toolMeta(row.step.tool);
  const Icon = meta.icon;
  const tool = row.step.tool ?? "";
  const running = live && row.step.status === "running";
  const stopped = unfinishedStep(row.step) === "stopped";
  const failed = row.step.status === "error" && !stopped;
  const verified = tool === "checkBuild" && row.step.text === BUILD_VERIFIED;
  const tint = failed ? c.destructive : verified ? c.success : toolTint(tool, c);
  // A file step reads as its path (the renamed-to one for a rename); others as their label.
  const path = FILE_TOOLS.has(tool) ? (tool === "renameFile" ? row.targets.at(-1) : row.targets[0]) : undefined;
  const more = path && tool !== "renameFile" ? row.targets.length - 1 : 0;
  const open = path && tool !== "deleteFiles" && onOpenFile ? () => onOpenFile(path) : undefined;
  const result =
    stopped ? (path ? "stopped" : undefined)
    : tool === "checkBuild" ? (failed ? "failed" : verified ? "passed" : row.step.text || "checked")
    : path ? (running ? meta.running : meta.done).toLowerCase()
    : undefined;

  return (
    <Animated.View entering={entering} style={[styles.step, { borderColor: c.border }]}>
      <Pressable onPress={open} disabled={!open} style={({ pressed }) => [styles.row, pressed && { backgroundColor: c.muted }]}>
        <Icon size={15} color={tint} />
        {path ? (
          <Text style={[styles.path, { color: failed ? c.destructive : c.foreground }]} numberOfLines={1} ellipsizeMode="head">
            {path}
            {more > 0 && <Text style={{ color: c.mutedForeground }}>{`  +${more}`}</Text>}
          </Text>
        ) : (
          <Text style={[styles.rowText, { color: failed ? c.destructive : c.foreground }]} numberOfLines={1}>
            {rowLabel(row, running)}
            {row.targets[0] && row.step.tool !== "delegateTasks" && <Text style={styles.target}>{` ${basename(row.targets[0])}`}</Text>}
          </Text>
        )}
        {running ? (
          <ActivityIndicator size="small" color={c.mutedForeground} />
        ) : failed ? (
          <CircleX size={14} color={c.destructive} />
        ) : (
          result && (
            <Text style={[styles.result, { color: verified ? c.success : c.mutedForeground }]} numberOfLines={1}>
              {result}
            </Text>
          )
        )}
      </Pressable>
      {failed && row.step.error && (
        <Pressable onPress={() => setErrorOpen((value) => !value)}>
          <Text
            style={[styles.error, { color: c.mutedForeground }]}
            numberOfLines={errorOpen ? undefined : 1}
          >
            {row.step.error}
          </Text>
        </Pressable>
      )}
    </Animated.View>
  );
}

/** The run's task checklist, like the web's RunTodoList. */
function TodoList({ todos, live, c }: { todos: Todo[]; live: boolean; c: Colors }) {
  return (
    <View style={styles.todos}>
      {todos.map(({ title, status }, index) => (
        <View key={index} accessible accessibilityLabel={`${todoStateLabel(status, live)}: ${title}`} style={styles.todo}>
          <View style={styles.todoMark}>
            {status === "done" ? (
              <CheckCircle2 size={14} color={c.success} />
            ) : status === "in_progress" && live ? (
              <View style={[styles.dot, { backgroundColor: c.brand }]} />
            ) : (
              <View style={[styles.dot, { borderWidth: 1, borderColor: c.mutedForeground }]} />
            )}
          </View>
          <Text style={[styles.todoTitle, { color: status === "done" ? c.mutedForeground : c.foreground }]}>{title}</Text>
        </View>
      ))}
    </View>
  );
}

/**
 * One assistant turn's agent activity, like the web's AgentRun: live with a
 * timer while running, then a one-line summary that expands to every step.
 */
export function AgentRun({
  steps: recordedSteps,
  todos = [],
  status,
  defaultOpen,
  onOpenFile,
}: {
  steps: AgentStep[];
  /** The run's checklist, as the web shows it. */
  todos?: Todo[];
  status: "processing" | "completed" | "cancelled";
  /** Open once the run ends: a run watched live stays open, history starts closed. */
  defaultOpen?: boolean;
  onOpenFile?: (path: string) => void;
}) {
  const c = useColors();
  const live = status === "processing";
  // Replies stored before endings closed their steps can still have open ones.
  const steps = live ? recordedSteps : closeOpenSteps(recordedSteps, false);
  const [open, setOpen] = useState(defaultOpen ?? false);
  // Mounted mid-run: the summary settles in when it ends. History stays still.
  const [startedLive] = useState(live);

  const rows = toRows(steps);
  // Rows that arrived since the last update form a batch that fades up with a
  // stagger. Rows already there on mount (history) never animate.
  const [batch, setBatch] = useState({ count: rows.length, start: rows.length });
  if (rows.length !== batch.count) {
    setBatch({ count: rows.length, start: Math.min(batch.count, rows.length) });
  }
  const toolSteps = steps.filter((step) => step.kind === "tool");
  const errors = toolSteps.filter((step) => step.status === "error" && unfinishedStep(step) !== "stopped").length;
  const changed = changedCount(toolSteps);
  const verified = toolSteps.some((step) => step.tool === "checkBuild" && step.text === BUILD_VERIFIED);

  // While it runs, one line says what it is doing, e.g. "Editing habit-card.tsx…".
  if (live) {
    return (
      <View>
        <View style={styles.liveLine}>
          <LiveDot c={c} />
          <LiveLabel text={liveStepLabel(rows, todos)} c={c} />
        </View>
        {todos.length > 0 && <TodoList todos={todos} live c={c} />}
      </View>
    );
  }

  const summary = [
    `${toolSteps.length} ${toolSteps.length === 1 ? "step" : "steps"}`,
    changed > 0 && `${changed} ${changed === 1 ? "file" : "files"} changed`,
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <Animated.View
      layout={LinearTransition.duration(200)}
      style={[styles.run, { backgroundColor: c.card, borderColor: c.border }]}
    >
      {/* A `[ RUN ]` strip, as on the web's windows. */}
      <Pressable
        style={({ pressed }) => [styles.header, { backgroundColor: pressed ? c.muted : c.background }]}
        onPress={() => setOpen((value) => !value)}
        disabled={rows.length === 0 && todos.length === 0}
      >
          <Animated.View entering={startedLive ? FadeIn.duration(300) : undefined} style={styles.summary}>
            <View style={[styles.bar, { backgroundColor: c.brand }]} />
            <Text style={[monoLabel, styles.flex, { color: c.mutedForeground }]}>[ Run ]</Text>
            {errors > 0 || status === "cancelled" ? (
              <>
                <CircleAlert size={13} color={status === "cancelled" ? c.mutedForeground : c.destructive} />
                <Text
                  style={[monoLabel, { color: status === "cancelled" ? c.mutedForeground : c.destructive }]}
                  numberOfLines={1}
                >
                  {status === "cancelled"
                    ? `Stopped · ${toolSteps.length} ${toolSteps.length === 1 ? "step" : "steps"}`
                    : `${errors} ${errors === 1 ? "error" : "errors"}`}
                </Text>
              </>
            ) : verified ? (
              <>
                <CheckCircle2 size={13} color={c.success} />
                <Text style={[monoLabel, { color: c.success }]}>Build verified</Text>
              </>
            ) : (
              <Text style={[monoLabel, { color: c.mutedForeground }]} numberOfLines={1}>
                {summary}
              </Text>
            )}
            <Chevron open={open} c={c} />
          </Animated.View>
      </Pressable>
      {open && (rows.length > 0 || todos.length > 0) && (
        <Animated.View
          entering={FadeIn.duration(200)}
          exiting={FadeOut.duration(150)}
          style={{ backgroundColor: c.card }}
        >
          {todos.length > 0 && <TodoList todos={todos} live={false} c={c} />}
          {rows.map((row, index) => {
            return (
              <StepRow
                key={row.key}
                row={row}
                live={live}
                entryIndex={index >= batch.start ? index - batch.start : undefined}
                c={c}
                onOpenFile={onOpenFile}
              />
            );
          })}
        </Animated.View>
      )}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  run: { borderWidth: 1, borderRadius: 6, overflow: "hidden" },
  header: { minHeight: 40, flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 14 },
  summary: { flex: 1, flexDirection: "row", alignItems: "center", gap: 8 },
  bar: { width: 2, height: 12, marginRight: 2 },
  dotWrap: { width: 16, height: 16, alignItems: "center", justifyContent: "center" },
  halo: { position: "absolute", width: 16, height: 16, borderRadius: 8 },
  dot: { width: 8, height: 8, borderRadius: 4 },
  todos: { gap: 4, paddingHorizontal: 14, paddingVertical: 10 },
  todo: { flexDirection: "row", gap: 10 },
  todoMark: { width: 16, height: 19, alignItems: "center", justifyContent: "center" },
  todoTitle: { flex: 1, fontSize: 13, lineHeight: 19, fontFamily: font.regular },
  liveLine: { flexDirection: "row", alignItems: "center", gap: 10 },
  step: { borderTopWidth: 1 },
  words: { fontSize: 14, lineHeight: 21, fontFamily: font.regular, paddingHorizontal: 14, paddingVertical: 11 },
  row: { flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 14, paddingVertical: 11 },
  rowText: { flex: 1, fontSize: 13, fontFamily: font.regular },
  target: { fontFamily: font.mono, fontSize: 12.5 },
  path: { flex: 1, fontSize: 13, fontFamily: font.mono },
  result: { fontSize: 12, fontFamily: font.mono, maxWidth: "40%" },
  thought: { marginLeft: 38, borderLeftWidth: 1, paddingLeft: 12, marginBottom: 10 },
  thoughtText: { fontSize: 12.5, lineHeight: 19, fontFamily: font.regular },
  error: { fontSize: 12, paddingLeft: 38, paddingRight: 14, paddingBottom: 10, fontFamily: font.regular },
});
