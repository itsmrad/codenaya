import { useQueries } from "convex/react";
import { useEffect, useMemo, useState } from "react";
import { ActivityIndicator, ScrollView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useConnectionLost } from "@/components/connection-banner";
import { LabelStrip } from "@/components/grid";
import { api } from "@/lib/api";
import { creditsView, type BillingSummary } from "@/lib/credits-view";
import { font, useColors } from "@/lib/theme";

/** Same clock check as the web's useBillingSummary. */
const CHECK_MS = 60_000;

/** Balance from `billingSummary.mine`, in the web Usage words. No buy button and no price. */
export default function CreditsSettings() {
  const c = useColors();
  const insets = useSafeAreaInsets();
  const lost = useConnectionLost();
  const [now, setNow] = useState(() => Date.now());
  const queries = useMemo(() => ({ mine: { query: api.billingSummary.mine, args: { now } } }), [now]);
  const result = useQueries(queries).mine;
  const summary = result instanceof Error ? undefined : (result as BillingSummary | undefined);
  const view = summary !== undefined ? creditsView(summary) : undefined;
  const refreshAt =
    summary && Math.min(summary.dayResetsAt, summary.monthResetsAt, summary.nextChangeAt ?? Infinity);

  useEffect(() => {
    if (refreshAt === undefined) return;
    const wait = Math.min(CHECK_MS, Math.max(1, refreshAt - Date.now()));
    const timer = setInterval(() => {
      if (Date.now() >= refreshAt) setNow(Date.now());
    }, wait);
    return () => clearInterval(timer);
  }, [refreshAt]);

  return (
    <ScrollView contentContainerStyle={{ paddingBottom: insets.bottom + 24 }}>
      <View style={[styles.section, { backgroundColor: c.card, borderColor: c.border }]}>
        <LabelStrip label="Your credits" />
        {result instanceof Error ? (
          <Text accessibilityRole="alert" style={[styles.note, { color: c.mutedForeground }]}>
            {"Couldn't load your credits."}
          </Text>
        ) : view === undefined ? (
          <View style={styles.loading}>
            {lost ? (
              <Text style={[styles.note, { color: c.mutedForeground }]}>{"Can't reach Codenaya. Reconnecting…"}</Text>
            ) : (
              <ActivityIndicator color={c.mutedForeground} accessibilityLabel="Loading usage" />
            )}
          </View>
        ) : (
          <>
            <Text style={[styles.plan, { color: c.mutedForeground }]}>{view.plan}. {"Runs on Codenaya's models use credits."}</Text>
            <Text style={[styles.leftNow, { color: c.foreground }]}>{view.left}</Text>
            {view.blocked ? (
              <Text accessibilityRole="alert" style={[styles.note, { color: c.foreground }]}>
                {view.blocked}
              </Text>
            ) : (
              view.rows.map((row) => (
                <View key={row.label} style={[styles.row, { borderColor: c.border }]}>
                  <Text style={[styles.label, { color: c.foreground }]}>{row.label}</Text>
                  <Text style={[styles.left, { color: c.foreground }]}>{row.left}</Text>
                  {row.resets ? <Text style={[styles.resets, { color: c.mutedForeground }]}>{row.resets}</Text> : null}
                </View>
              ))
            )}
          </>
        )}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  section: { marginTop: 20, borderTopWidth: 1, borderBottomWidth: 1 },
  plan: { fontSize: 13, fontFamily: font.regular, paddingHorizontal: 16, paddingTop: 14, paddingBottom: 4 },
  leftNow: { fontSize: 17, fontFamily: font.semibold, paddingHorizontal: 16, paddingBottom: 8 },
  row: { paddingHorizontal: 16, paddingVertical: 14, borderTopWidth: 1, gap: 4 },
  label: { fontSize: 15, fontFamily: font.medium },
  left: { fontSize: 15, fontFamily: font.regular },
  resets: { fontSize: 12, fontFamily: font.regular },
  note: { fontSize: 14, fontFamily: font.regular, padding: 16 },
  loading: { padding: 24, alignItems: "center" },
});
