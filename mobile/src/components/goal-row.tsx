import { useMutation, useQuery } from "convex/react";
import { useRef, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { toast } from "@/components/dialogs";
import { Button } from "@/components/form";
import { X } from "@/components/icons";
import { api } from "@/lib/api";
import { errorMessage } from "@/lib/format";
import { goalCreditsLine, goalShown, goalStatusLine } from "@/lib/shared";
import { font, useColors } from "@/lib/theme";

import type { Id } from "../../../convex/_generated/dataModel";

/** The chat's goal, as above the web's composer: what it is, how far it is, and Stop. Started on the web. */
export function GoalRow({ conversationId, messages, waiting, runningGoalId }: {
  conversationId: Id<"conversations">;
  messages: readonly { role: string; _creationTime: number }[] | undefined;
  /** Its next round waits for its turn. */
  waiting: boolean;
  runningGoalId?: Id<"chatGoals">;
}) {
  const c = useColors();
  const goal = useQuery(api.chatGoals.latest, { conversationId });
  const stopGoal = useMutation(api.chatGoals.stop);
  const [stopping, setStopping] = useState(false);
  const [dismissed, setDismissed] = useState<Id<"chatGoals">>();
  // State arrives a render later than a second tap can.
  const busy = useRef(false);

  if (!goal || goal._id === dismissed || !goalShown(goal, messages)) return null;
  const used = goalCreditsLine(goal);

  const stop = async () => {
    if (busy.current) return;
    busy.current = true;
    setStopping(true);
    try {
      await stopGoal({ goalId: goal._id });
    } catch (error) {
      toast.error(errorMessage(error, "Couldn't stop the goal. Try again in a moment."));
    } finally {
      busy.current = false;
      setStopping(false);
    }
  };

  return (
    <View style={[styles.row, { borderColor: c.border }]}>
      <View style={styles.text}>
        <Text style={[styles.goal, { color: c.foreground }]} numberOfLines={2}>
          Goal: {goal.text}
        </Text>
        <Text accessibilityLiveRegion="polite" style={[styles.state, { color: c.mutedForeground }]}>
          {goalStatusLine(goal, { waiting, running: runningGoalId === goal._id })}
          {used ? ` · ${used}` : ""}
        </Text>
      </View>
      {goal.status === "active" ? (
        <Button label="Stop goal" variant="outline" busy={stopping} onPress={() => void stop()} />
      ) : (
        <Pressable onPress={() => setDismissed(goal._id)} hitSlop={12} accessibilityRole="button" accessibilityLabel="Dismiss goal">
          <X size={16} color={c.mutedForeground} />
        </Pressable>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", gap: 12, borderTopWidth: 1, paddingHorizontal: 16, paddingVertical: 8 },
  text: { flex: 1, minWidth: 0 },
  goal: { fontSize: 14, fontFamily: font.medium },
  state: { marginTop: 2, fontSize: 12, fontFamily: font.regular },
});
