import { useQueries } from "convex/react";
import { useRouter } from "expo-router";
import { useEffect, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import Animated from "react-native-reanimated";

import { useConnectionLost } from "@/components/connection-banner";
import { LabelStrip, monoLabel } from "@/components/grid";
import { ChevronRight } from "@/components/icons";
import { api } from "@/lib/api";
import { PULSE } from "@/lib/motion";
import { needsYouQuestion, nextNeedsYouLookAt, waitingNeedsYou, type WaitingApproval } from "@/lib/needs-you";
import { font, useColors } from "@/lib/theme";

const QUERIES = { waiting: { query: api.integrations.listOwnPendingApprovals, args: {} } };

/** The owner's waiting questions, same items as the web's needs-you list. Nothing waiting = nothing shown. */
export function NeedsYouList({ bleed = true }: { bleed?: boolean }) {
  const c = useColors();
  const section = [styles.section, bleed && styles.bleed, { backgroundColor: c.card, borderColor: c.border }];
  const router = useRouter();
  const lost = useConnectionLost();
  const result = useQueries(QUERIES).waiting;
  const rows = result instanceof Error ? undefined : (result as WaitingApproval[] | undefined);
  const [now, setNow] = useState(() => Date.now());
  const waiting = rows ? waitingNeedsYou(rows, now) : [];

  useEffect(() => {
    if (!rows?.length) return;
    const next = nextNeedsYouLookAt(rows, Date.now());
    if (next === null) return;
    const wait = Math.min(15_000, Math.max(250, next - Date.now()));
    const timer = setTimeout(() => setNow(Date.now()), wait);
    return () => clearTimeout(timer);
  }, [rows, now]);

  if (result instanceof Error) {
    return (
      <View style={section}>
        <LabelStrip label="What needs you" />
        <Text accessibilityRole="alert" style={[styles.note, { color: c.mutedForeground }]}>
          {"Couldn't load what needs you."}
        </Text>
      </View>
    );
  }

  if (rows === undefined) {
    if (!lost) return null;
    return (
      <View style={section}>
        <LabelStrip label="What needs you" />
        <View style={styles.skeletonRow}>
          <Animated.View style={[styles.skeleton, { backgroundColor: c.muted }, PULSE]} />
        </View>
      </View>
    );
  }

  if (waiting.length === 0) return null;

  return (
    <View style={[section, { backgroundColor: c.card }]} accessibilityRole="summary">
      <LabelStrip
        label="What needs you"
        right={<Text style={[monoLabel, { color: c.mutedForeground }]}>{waiting.length}</Text>}
      />
      {waiting.map((row) => (
        <Pressable
          key={row._id}
          onPress={() => router.push(`/projects/${row.projectId}`)}
          accessibilityRole="button"
          accessibilityLabel={`${needsYouQuestion(row)}. ${row.projectName}. Opens the project chat.`}
          style={({ pressed }) => [styles.row, { borderColor: c.border }, pressed && { backgroundColor: c.muted }]}
        >
          <View style={styles.text}>
            <Text style={[styles.question, { color: c.foreground }]}>{needsYouQuestion(row)}</Text>
            <Text style={[styles.detail, { color: c.mutedForeground }]} numberOfLines={2}>
              {row.projectName}
              {row.argsPreview ? ` · ${row.argsPreview}` : ""}
            </Text>
          </View>
          <ChevronRight size={16} color={c.mutedForeground} />
        </Pressable>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  section: { marginTop: 8, marginBottom: 8, borderTopWidth: 1, borderBottomWidth: 1 },
  bleed: { marginHorizontal: -16 },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderBottomWidth: 1,
  },
  text: { flex: 1, minWidth: 0 },
  question: { fontSize: 15, fontFamily: font.medium },
  detail: { fontSize: 12, fontFamily: font.regular, marginTop: 2 },
  note: { fontSize: 14, fontFamily: font.regular, padding: 16 },
  skeletonRow: { padding: 16 },
  skeleton: { height: 44, borderRadius: 4 },
});
