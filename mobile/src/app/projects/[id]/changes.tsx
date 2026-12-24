import { type RequestForQueries, useQueries, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { useMemo, useState } from "react";
import { ActivityIndicator, ScrollView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import type { Id } from "../../../../../convex/_generated/dataModel";
import { useConnectionLost } from "@/components/connection-banner";
import { Sheet, SheetRow } from "@/components/sheet";
import { api } from "@/lib/api";
import { timeAgo } from "@/lib/format";
import { changeDetail, collapseUnchanged, cutDiff, lineDiff, type DiffRow } from "@/lib/run-changes";
import { font, useColors } from "@/lib/theme";

type RunChange = NonNullable<FunctionReturnType<typeof api.checkpoints.listChanges>>[number];

/** Files a run changed, then one file's diff. Read only: no revert. */
export default function RunChanges() {
  const c = useColors();
  const insets = useSafeAreaInsets();
  const lost = useConnectionLost();
  const router = useRouter();
  const { id, path: pathParam, run } = useLocalSearchParams<{ id: string; path?: string; run?: string }>();
  const projectId = id as Id<"projects">;
  const path = typeof pathParam === "string" ? pathParam : undefined;
  const checkpoints = useQuery(api.checkpoints.list, { projectId });
  const [checkpointId, setCheckpointId] = useState<Id<"checkpoints">>();
  const [pickRun, setPickRun] = useState(false);
  const currentId = (typeof run === "string" ? (run as Id<"checkpoints">) : checkpointId) ?? checkpoints?.[0]?._id;
  const current = checkpoints?.find((item) => item._id === currentId);

  const changeQueries = useMemo(() => {
    const request: RequestForQueries = {};
    if (currentId) request.changes = { query: api.checkpoints.listChanges, args: { checkpointId: currentId } };
    return request;
  }, [currentId]);
  const changesResult = useQueries(changeQueries).changes as RunChange[] | null | undefined | Error;
  const diffQueries = useMemo(() => {
    const request: RequestForQueries = {};
    if (currentId && path) request.diff = { query: api.checkpoints.fileDiff, args: { checkpointId: currentId, path } };
    return request;
  }, [currentId, path]);
  const diffResult = useQueries(diffQueries).diff;

  const note = (text: string) => (
    <Text style={[styles.note, { color: c.mutedForeground }]}>{text}</Text>
  );

  return (
    <View style={[styles.flex, { backgroundColor: c.background }]}>
      <Stack.Screen options={{ title: path ?? "What changed" }} />
      {checkpoints === undefined ? (
        lost ? note("Can't reach Codenaya. Reconnecting…") : <ActivityIndicator style={styles.flex} color={c.mutedForeground} />
      ) : checkpoints.length === 0 ? (
        note("No runs yet.")
      ) : path && currentId ? (
        <DiffPane result={diffResult} lost={lost} />
      ) : (
        <ScrollView contentContainerStyle={{ paddingBottom: insets.bottom + 24 }}>
          <SheetRow
            label={current?.label || "Latest run"}
            detail={current ? `Before run · ${timeAgo(current._creationTime)}` : undefined}
            onPress={() => setPickRun(true)}
          />
          {changesResult instanceof Error ? (
            <Text accessibilityRole="alert" style={[styles.note, { color: c.mutedForeground }]}>
              {"Couldn't load changes."}
            </Text>
          ) : changesResult === undefined ? (
            lost ? note("Can't reach Codenaya. Reconnecting…") : <ActivityIndicator style={styles.pad} color={c.mutedForeground} />
          ) : changesResult === null ? (
            note("Too many files to diff.")
          ) : changesResult.length === 0 ? (
            note("This run changed no files.")
          ) : (
            changesResult.map((change: RunChange) => (
              <SheetRow
                key={change.path}
                label={change.path}
                detail={changeDetail(change)}
                onPress={() =>
                  currentId &&
                  router.push({ pathname: "/projects/[id]/changes", params: { id, path: change.path, run: currentId } })
                }
              />
            ))
          )}
        </ScrollView>
      )}
      <Sheet visible={pickRun} title="Runs" onClose={() => setPickRun(false)}>
        {checkpoints?.map((checkpoint) => (
          <SheetRow
            key={checkpoint._id}
            label={checkpoint.label || "Agent run"}
            detail={`Before run · ${timeAgo(checkpoint._creationTime)}`}
            selected={checkpoint._id === currentId}
            onPress={() => {
              setCheckpointId(checkpoint._id);
              setPickRun(false);
            }}
          />
        ))}
      </Sheet>
    </View>
  );
}

function DiffPane({
  result,
  lost,
}: {
  result: unknown;
  lost: boolean;
}) {
  const c = useColors();
  const insets = useSafeAreaInsets();
  if (result instanceof Error) {
    return (
      <Text accessibilityRole="alert" style={[styles.note, { color: c.mutedForeground }]}>
        {"Couldn't load this diff."}
      </Text>
    );
  }
  if (result === undefined) {
    return lost ? (
      <Text style={[styles.note, { color: c.mutedForeground }]}>{"Can't reach Codenaya. Reconnecting…"}</Text>
    ) : (
      <ActivityIndicator style={styles.flex} color={c.mutedForeground} />
    );
  }
  if (result === null) {
    return <Text style={[styles.note, { color: c.mutedForeground }]}>This file no longer differs from the checkpoint.</Text>;
  }
  const diff = result as { binary: boolean; tooLarge: boolean; before?: string; after?: string };
  if (diff.binary) {
    return <Text style={[styles.note, { color: c.mutedForeground }]}>Binary file changed. There is no text diff.</Text>;
  }
  if (diff.tooLarge || diff.before === undefined || diff.after === undefined) {
    return <Text style={[styles.note, { color: c.mutedForeground }]}>This file is too large to diff.</Text>;
  }
  const diffed = lineDiff(diff.before, diff.after);
  const { lines, cut } = cutDiff(collapseUnchanged(diffed.lines));
  return (
    <ScrollView contentContainerStyle={{ padding: 12, paddingBottom: insets.bottom + 24 }}>
      {diffed.block && (
        <Text style={[styles.cut, { color: c.mutedForeground }]}>This diff is shown as one block.</Text>
      )}
      {lines.map((line: DiffRow, index) =>
        line.kind === "skip" ? (
          <Text key={index} style={[styles.skip, { color: c.mutedForeground }]}>
            {line.label}
          </Text>
        ) : (
          <Text
            key={index}
            style={[
              styles.line,
              {
                color: line.kind === "add" ? c.success : line.kind === "del" ? c.destructive : c.foreground,
                backgroundColor: line.kind === "same" ? "transparent" : c.muted,
              },
            ]}
          >
            {line.kind === "add" ? "+ " : line.kind === "del" ? "− " : "  "}
            {line.text}
          </Text>
        ),
      )}
      {cut && (
        <Text style={[styles.cut, { color: c.mutedForeground }]}>This diff is cut. The rest is not shown.</Text>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  pad: { marginTop: 24 },
  note: { fontSize: 14, fontFamily: font.regular, padding: 16, textAlign: "center" },
  line: { fontFamily: font.mono, fontSize: 12, lineHeight: 18 },
  skip: { fontFamily: font.regular, fontSize: 12, paddingVertical: 6 },
  cut: { fontSize: 13, fontFamily: font.regular, marginTop: 12 },
});
