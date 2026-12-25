import { useQueries } from "convex/react";
import { ActivityIndicator, ScrollView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useConnectionLost } from "@/components/connection-banner";
import { LabelStrip } from "@/components/grid";
import { api } from "@/lib/api";
import { botLastRunLabel, botScheduleLabel, botStateLabel, type BotRow } from "@/lib/bots-view";
import { timeAgo } from "@/lib/format";
import { font, useColors } from "@/lib/theme";

const QUERIES = { list: { query: api.botViews.list, args: {} } };

/** The owner's bots: state, schedule and last run. Read only. */
export default function BotsSettings() {
  const c = useColors();
  const insets = useSafeAreaInsets();
  const lost = useConnectionLost();
  const result = useQueries(QUERIES).list;
  const data = result instanceof Error ? undefined : (result as { bots: BotRow[]; truncated: boolean } | undefined);

  return (
    <ScrollView contentContainerStyle={{ paddingBottom: insets.bottom + 24 }}>
      <View style={[styles.section, { backgroundColor: c.card, borderColor: c.border }]}>
        <LabelStrip label="Your bots" />
        {result instanceof Error ? (
          <Text accessibilityRole="alert" style={[styles.note, { color: c.mutedForeground }]}>
            {"Couldn't load your bots."}
          </Text>
        ) : data === undefined ? (
          <View style={styles.loading}>
            {lost ? (
              <Text style={[styles.note, { color: c.mutedForeground }]}>{"Can't reach Codenaya. Reconnecting…"}</Text>
            ) : (
              <ActivityIndicator color={c.mutedForeground} accessibilityLabel="Loading bots" />
            )}
          </View>
        ) : data.bots.length === 0 ? (
          <Text style={[styles.note, { color: c.mutedForeground }]}>No bots yet.</Text>
        ) : (
          data.bots.map((bot) => (
            <View
              key={bot._id}
              style={[styles.row, { borderColor: c.border }]}
              accessibilityLabel={`${bot.name}, ${botStateLabel(bot)}, ${botScheduleLabel(bot)}, ${botLastRunLabel(bot, timeAgo)}`}
            >
              <Text style={[styles.name, { color: c.foreground }]}>{bot.name}</Text>
              <Text style={[styles.detail, { color: c.mutedForeground }]}>
                {botStateLabel(bot)} · {botScheduleLabel(bot)}
              </Text>
              <Text style={[styles.detail, { color: c.mutedForeground }]}>{botLastRunLabel(bot, timeAgo)}</Text>
            </View>
          ))
        )}
        {data?.truncated && (
          <Text style={[styles.note, { color: c.mutedForeground }]}>Only the first {data.bots.length} bots are shown.</Text>
        )}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  section: { marginTop: 20, borderTopWidth: 1, borderBottomWidth: 1 },
  row: { paddingHorizontal: 16, paddingVertical: 14, borderTopWidth: 1, gap: 4 },
  name: { fontSize: 15, fontFamily: font.medium },
  detail: { fontSize: 12, fontFamily: font.regular },
  note: { fontSize: 14, fontFamily: font.regular, padding: 16 },
  loading: { padding: 24, alignItems: "center" },
});
