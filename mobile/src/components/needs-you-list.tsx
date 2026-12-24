import { useMutation, useQueries } from "convex/react";
import { useRouter } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import Animated from "react-native-reanimated";

import { useConnectionLost } from "@/components/connection-banner";
import { toast } from "@/components/dialogs";
import { Button } from "@/components/form";
import { LabelStrip, monoLabel } from "@/components/grid";
import { ChevronRight } from "@/components/icons";
import { api } from "@/lib/api";
import { errorMessage } from "@/lib/format";
import { PULSE } from "@/lib/motion";
import { formatDeadline, needsYouQuestion, nextNeedsYouLookAt, providerName, waitingNeedsYou, type WaitingApproval } from "@/lib/needs-you";
import { font, useColors } from "@/lib/theme";

const QUERIES = { waiting: { query: api.integrations.listOwnPendingApprovals, args: {} } };

/**
 * The owner's waiting questions, same items as the web's needs-you list, each with the web card's
 * Approve and Deny. Nothing waiting = nothing shown.
 */
export function NeedsYouList({ bleed = true }: { bleed?: boolean }) {
  const c = useColors();
  const section = [styles.section, bleed && styles.bleed, { backgroundColor: c.card, borderColor: c.border }];
  const lost = useConnectionLost();
  const result = useQueries(QUERIES).waiting;
  const rows = result instanceof Error ? undefined : (result as WaitingApproval[] | undefined);
  const [now, setNow] = useState(() => Date.now());
  const waiting = rows ? waitingNeedsYou(rows, now) : [];
  // One that lapses on screen stays, saying so, until the server takes it off the list.
  const [openedAt] = useState(now);
  const shown = rows ? waitingNeedsYou(rows, openedAt) : [];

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

  if (shown.length === 0) return null;

  return (
    <View style={[section, { backgroundColor: c.card }]} accessibilityRole="summary">
      <LabelStrip
        label="What needs you"
        right={<Text style={[monoLabel, { color: c.mutedForeground }]}>{waiting.length}</Text>}
      />
      {shown.map((row) => (
        <Question key={row._id} row={row} lapsed={row.expiresAt <= now} />
      ))}
    </View>
  );
}

/** One question: what would run and with which values, until when, and the two answers. */
function Question({ row, lapsed }: { row: WaitingApproval; lapsed: boolean }) {
  const c = useColors();
  const router = useRouter();
  const resolve = useMutation(api.integrations.resolveApproval);
  const [deciding, setDeciding] = useState<"approved" | "denied">();
  // State arrives a render later than a second tap can.
  const busy = useRef(false);

  const decide = async (decision: "approved" | "denied") => {
    if (busy.current) return;
    busy.current = true;
    setDeciding(decision);
    try {
      if ((await resolve({ id: row._id, decision })) === "expired") {
        toast.error("This request expired before it was answered.", "The agent stopped waiting. Ask again to retry.");
      } else {
        toast.success(decision === "approved" ? `Approved ${row.toolName}` : `Denied ${row.toolName}`);
      }
    } catch (error) {
      toast.error(errorMessage(error, "Unable to record your decision. Please try again."));
    } finally {
      busy.current = false;
      setDeciding(undefined);
    }
  };

  return (
    <View style={[styles.item, { borderColor: c.border }]}>
      <Pressable
        onPress={() => router.push(`/projects/${row.projectId}`)}
        accessibilityRole="button"
        accessibilityLabel={`${needsYouQuestion(row)}. ${row.projectName}. Opens the project chat.`}
        style={({ pressed }) => [styles.row, pressed && { backgroundColor: c.muted }]}
      >
        <View style={styles.text}>
          <Text style={[styles.question, { color: c.foreground }]}>{needsYouQuestion(row)}</Text>
          <Text style={[styles.detail, { color: c.mutedForeground }]} numberOfLines={1}>
            {row.projectName}
          </Text>
        </View>
        <ChevronRight size={16} color={c.mutedForeground} />
      </Pressable>
      <View style={styles.answer}>
        <Text style={[styles.detail, { color: c.mutedForeground }]}>
          This runs against your real {providerName(row.providerId)} data, outside this project. It cannot be undone by
          editing a file or reverting a commit.
        </Text>
        <ScrollView
          nestedScrollEnabled
          style={[styles.args, { borderColor: c.border, backgroundColor: c.background }]}
          contentContainerStyle={styles.argsBody}
        >
          <Text style={[styles.argsText, { color: c.foreground }]}>{row.argsPreview}</Text>
        </ScrollView>
        <Text accessibilityLiveRegion="polite" style={[styles.detail, { color: c.mutedForeground }]}>
          {lapsed
            ? "This request expired and the agent stopped waiting. Nothing ran. Ask again if you still want it."
            : `Waiting for your decision · expires ${formatDeadline(row.expiresAt)}`}
        </Text>
        {!lapsed && (
          <View style={styles.buttons}>
            <Button
              label="Deny"
              accessibilityLabel={`Deny ${row.toolName}`}
              variant="outline"
              busy={deciding === "denied"}
              disabled={deciding !== undefined}
              onPress={() => void decide("denied")}
            />
            <Button
              label="Approve this run"
              accessibilityLabel={`Approve and run ${row.toolName}`}
              variant="destructive"
              busy={deciding === "approved"}
              disabled={deciding !== undefined}
              onPress={() => void decide("approved")}
            />
          </View>
        )}
      </View>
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
  },
  item: { borderBottomWidth: 1 },
  answer: { gap: 10, paddingHorizontal: 16, paddingBottom: 16 },
  args: { maxHeight: 160, borderWidth: 1, borderRadius: 6 },
  argsBody: { padding: 10 },
  argsText: { fontSize: 12, lineHeight: 18, fontFamily: font.mono },
  buttons: { flexDirection: "row", gap: 10 },
  text: { flex: 1, minWidth: 0 },
  question: { fontSize: 15, fontFamily: font.medium },
  detail: { fontSize: 12, fontFamily: font.regular, marginTop: 2 },
  note: { fontSize: 14, fontFamily: font.regular, padding: 16 },
  skeletonRow: { padding: 16 },
  skeleton: { height: 44, borderRadius: 4 },
});
