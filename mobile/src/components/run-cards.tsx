import { type ReactNode, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { type EndingAction, STUCK_REASONS } from "@/lib/shared";
import { font, useColors } from "@/lib/theme";

const usd = (value: number) => `$${value.toFixed(2)}`;

function CardButton({ label, disabled, onPress }: { label: string; disabled?: boolean; onPress: () => void }) {
  const c = useColors();
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      style={({ pressed }) => [
        styles.button,
        { borderColor: c.border, backgroundColor: pressed ? c.muted : c.background },
        disabled && styles.disabled,
      ]}
    >
      <Text style={[styles.buttonText, { color: c.foreground }]}>{label}</Text>
    </Pressable>
  );
}

function Card({ label, children }: { label: string; children: ReactNode }) {
  const c = useColors();
  return (
    <View accessibilityLabel={label} style={[styles.card, { borderColor: c.border, backgroundColor: c.card }]}>
      {children}
    </View>
  );
}

/** Under the last reply: why its run ended before it was done, and the one thing to do about it. */
export function EndingCard({
  text,
  done,
  action,
  disabled,
  onAct,
}: {
  text: string;
  done?: string;
  action: EndingAction;
  /** A run is going: nothing that starts one. */
  disabled?: boolean;
  /** True once it sent a message. */
  onAct: () => Promise<boolean>;
}) {
  const c = useColors();
  // Stays on after a send: a new reply takes the card away, and until it shows a tap would send a second time.
  const [busy, setBusy] = useState(false);
  const sends = action.kind === "retry" || action.kind === "continue" || action.kind === "send";
  return (
    <Card label="How this run ended">
      <Text style={[styles.text, { color: c.foreground }]}>{text}</Text>
      {done ? <Text style={[styles.text, { color: c.mutedForeground }]}>{done}</Text> : null}
      <CardButton
        label={action.label}
        disabled={sends && (disabled || busy)}
        onPress={async () => {
          if (!sends) return void onAct();
          setBusy(true);
          if (!(await onAct().catch(() => false))) setBusy(false);
        }}
      />
    </Card>
  );
}

/** As on the web: a run stopped going in circles, with undo, a stronger model, or a look first. */
export function StuckCard({
  stuck,
  filePath,
  retry,
  onDiagnose,
  onRestore,
  onOpenFile,
}: {
  stuck: { reason: keyof typeof STUCK_REASONS; error?: string };
  filePath?: string;
  /** `onRetry`: true once it sent the request again. */
  retry?: { label: string; costUsd: readonly [number, number]; disabled: boolean; onRetry: () => Promise<boolean> };
  onDiagnose?: () => void;
  onRestore?: () => void;
  onOpenFile?: (path: string) => void;
}) {
  const c = useColors();
  // Locked from the tap, as EndingCard: a second one before the new run shows would send, and charge, twice.
  const [retrying, setRetrying] = useState(false);
  return (
    <Card label="The agent got stuck">
      <Text style={[styles.title, { color: c.foreground }]}>The agent got stuck</Text>
      <Text style={[styles.text, { color: c.mutedForeground }]}>It stopped early because {STUCK_REASONS[stuck.reason]}.</Text>
      {stuck.error ? (
        <Text selectable style={[styles.error, { color: c.foreground, backgroundColor: c.muted }]}>
          {stuck.error}
        </Text>
      ) : null}
      {retry && (
        <CardButton
          label={`Retry on ${retry.label} · ~${usd(retry.costUsd[0])}–${usd(retry.costUsd[1])}`}
          disabled={retry.disabled || retrying}
          onPress={async () => {
            setRetrying(true);
            if (!(await retry.onRetry().catch(() => false))) setRetrying(false);
          }}
        />
      )}
      {onDiagnose && <CardButton label="Diagnose in Ask / Plan mode" onPress={onDiagnose} />}
      {onRestore && <CardButton label="Restore to before this run" onPress={onRestore} />}
      {filePath && onOpenFile && <CardButton label={`Open ${filePath.split("/").pop()}`} onPress={() => onOpenFile(filePath)} />}
    </Card>
  );
}

const styles = StyleSheet.create({
  card: { borderWidth: 1, borderRadius: 6, padding: 16, gap: 10, alignItems: "flex-start" },
  title: { fontSize: 14, fontFamily: font.medium },
  text: { fontSize: 14, lineHeight: 21, fontFamily: font.regular },
  error: { alignSelf: "stretch", fontSize: 12, lineHeight: 18, fontFamily: font.mono, borderRadius: 6, padding: 8 },
  button: { minHeight: 44, justifyContent: "center", borderWidth: 1, borderRadius: 6, paddingHorizontal: 14, paddingVertical: 8 },
  buttonText: { fontSize: 14, fontFamily: font.medium },
  disabled: { opacity: 0.5 },
});
