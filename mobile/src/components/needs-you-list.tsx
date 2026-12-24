import { useAuth } from "@clerk/expo";
import { useMutation, useQueries } from "convex/react";
import { useRouter } from "expo-router";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import Animated from "react-native-reanimated";

import { useConnectionLost } from "@/components/connection-banner";
import { toast } from "@/components/dialogs";
import { Button, Field } from "@/components/form";
import { LabelStrip, monoLabel } from "@/components/grid";
import { ChevronRight } from "@/components/icons";
import { api } from "@/lib/api";
import { saveEnvVar } from "@/lib/env-vars";
import { errorMessage } from "@/lib/format";
import { PULSE } from "@/lib/motion";
import {
  formatDeadline,
  isQuestion,
  needsYouQuestion,
  nextNeedsYouLookAt,
  providerName,
  waitingNeedsYou,
  type WaitingApproval,
  type WaitingQuestion,
  type WaitingRow,
} from "@/lib/needs-you";
import { classifyEnvKey, ENV_VAR_SAVED, ENV_VAR_SKIPPED, MAX_ANSWER_LENGTH } from "@/lib/shared";
import { font, useColors } from "@/lib/theme";

const QUERIES = {
  waiting: { query: api.integrations.listOwnPendingApprovals, args: {} },
  questions: { query: api.runQuestions.listOwnPending, args: {} },
};

/**
 * What the owner's runs wait for, same items as the web's needs-you list, each with the web card's
 * answers. Nothing waiting = nothing shown. With a `projectId`, only that project's, for its chat.
 */
export function NeedsYouList({ bleed = true, projectId }: { bleed?: boolean; projectId?: WaitingRow["projectId"] }) {
  const c = useColors();
  const section = [styles.section, bleed && styles.bleed, { backgroundColor: c.card, borderColor: c.border }];
  const lost = useConnectionLost();
  const { waiting: result, questions } = useQueries(QUERIES);
  const rows = useMemo(() => {
    if (!Array.isArray(result)) return undefined;
    // A backend from before questions can't list them; its approvals still show.
    const all: WaitingRow[] = [...(result as WaitingApproval[]), ...(Array.isArray(questions) ? (questions as WaitingQuestion[]) : [])];
    return projectId ? all.filter((row) => row.projectId === projectId) : all;
  }, [result, questions, projectId]);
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

  // Above the chat's message box only what can be answered.
  if (projectId && !rows) return null;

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

  const list = (
    <View style={[section, projectId !== undefined && styles.inChat]} accessibilityRole="summary">
      <LabelStrip
        label="What needs you"
        right={<Text style={[monoLabel, { color: c.mutedForeground }]}>{waiting.length}</Text>}
      />
      {shown.map((row) => {
        const props = { lapsed: row.expiresAt <= now, inChat: Boolean(projectId) };
        if (!isQuestion(row)) return <Approval key={row._id} row={row} {...props} />;
        return row.envVarName ? (
          <SecretQuestion key={row._id} row={row} name={row.envVarName} {...props} />
        ) : (
          <Question key={row._id} row={row} {...props} />
        );
      })}
    </View>
  );
  // Several waiting at once, or a long one, must leave room for the chat and the keyboard.
  return projectId ? (
    <ScrollView style={styles.chatScroll} keyboardShouldPersistTaps="handled">
      {list}
    </ScrollView>
  ) : (
    list
  );
}

/** What waits and in which project; opens that project's chat, unless this is it. */
function Item({ row, inChat, children }: { row: WaitingRow; inChat: boolean; children: ReactNode }) {
  const c = useColors();
  const router = useRouter();
  const question = <Text style={[styles.question, { color: c.foreground }]}>{needsYouQuestion(row)}</Text>;
  return (
    <View style={[styles.item, { borderColor: c.border }]}>
      {inChat ? (
        <View style={styles.row}>{question}</View>
      ) : (
        <Pressable
          onPress={() => router.push(`/projects/${row.projectId}`)}
          accessibilityRole="button"
          accessibilityLabel={`${needsYouQuestion(row)}. ${row.projectName}. Opens the project chat.`}
          style={({ pressed }) => [styles.row, pressed && { backgroundColor: c.muted }]}
        >
          <View style={styles.text}>
            {question}
            <Text style={[styles.detail, { color: c.mutedForeground }]} numberOfLines={1}>
              {row.projectName}
            </Text>
          </View>
          <ChevronRight size={16} color={c.mutedForeground} />
        </Pressable>
      )}
      <View style={styles.answer}>{children}</View>
    </View>
  );
}

function Detail({ text }: { text: string }) {
  const c = useColors();
  return (
    <ScrollView
      nestedScrollEnabled
      style={[styles.args, { borderColor: c.border, backgroundColor: c.background }]}
      contentContainerStyle={styles.argsBody}
    >
      <Text style={[styles.argsText, { color: c.foreground }]}>{text}</Text>
    </ScrollView>
  );
}

/** One question of the agent's: its options, and a box for the owner's own words where it takes them. */
function Question({ row, lapsed, inChat }: { row: WaitingQuestion; lapsed: boolean; inChat: boolean }) {
  const c = useColors();
  const answer = useMutation(api.runQuestions.answer);
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [tooLate, setTooLate] = useState(false);
  // State arrives a render later than a second tap can.
  const busy = useRef(false);
  const closed = lapsed || tooLate;

  const send = async (given: { optionId: string } | { text: string }) => {
    if (busy.current) return;
    busy.current = true;
    setSending(true);
    try {
      const result = await answer({ id: row._id, ...given });
      if (result === "expired") {
        setTooLate(true);
        toast.error("Your answer came too late.", "The agent had stopped waiting.");
      } else if (result === "answered") {
        toast.error("This question was already answered.");
      }
    } catch (error) {
      toast.error(errorMessage(error, "Unable to send your answer. Please try again."));
    } finally {
      busy.current = false;
      setSending(false);
    }
  };

  return (
    <Item row={row} inChat={inChat}>
      {row.detail ? <Detail text={row.detail} /> : null}
      <Text accessibilityLiveRegion="polite" style={[styles.detail, { color: c.mutedForeground }]}>
        {closed
          ? "The agent stopped waiting for an answer."
          : `Waiting for your answer · expires ${formatDeadline(row.expiresAt)}`}
      </Text>
      {!closed &&
        row.options.map(({ id, label }) => (
          <Pressable
            key={id}
            onPress={() => void send({ optionId: id })}
            disabled={sending}
            accessibilityRole="button"
            style={({ pressed }) => [
              styles.option,
              { borderColor: c.border },
              pressed && { backgroundColor: c.muted },
              sending && styles.dim,
            ]}
          >
            <Text style={[styles.optionText, { color: c.foreground }]}>{label}</Text>
          </Pressable>
        ))}
      {!closed && row.allowText && (
        <>
          <Field
            label="Your answer"
            value={text}
            onChangeText={setText}
            maxLength={MAX_ANSWER_LENGTH}
            autoCapitalize="sentences"
            autoCorrect
            multiline
          />
          <Button label="Send answer" variant="outline" busy={sending} disabled={!text.trim()} onPress={() => void send({ text })} />
        </>
      )}
    </Item>
  );
}

/**
 * Asks for an environment variable, as the web's card does. The value goes from
 * this private field to the project's variables; the agent only hears that it is saved.
 */
function SecretQuestion({ row, name, lapsed, inChat }: { row: WaitingQuestion; name: string; lapsed: boolean; inChat: boolean }) {
  const c = useColors();
  const { getToken } = useAuth();
  const answer = useMutation(api.runQuestions.answer);
  const setPublicEnvVar = useMutation(api.envVars.setPublicEnvVar);
  const [value, setValue] = useState("");
  const [sending, setSending] = useState<typeof ENV_VAR_SAVED | typeof ENV_VAR_SKIPPED>();
  const [tooLate, setTooLate] = useState(false);
  // State arrives a render later than a second tap can.
  const busy = useRef(false);
  const closed = lapsed || tooLate;

  const send = async (optionId: typeof ENV_VAR_SAVED | typeof ENV_VAR_SKIPPED) => {
    if (busy.current) return;
    busy.current = true;
    setSending(optionId);
    const saving = optionId === ENV_VAR_SAVED;
    let saved = false;
    try {
      if (saving) {
        const refused = await saveEnvVar(
          // A copied key often brings a space along.
          { projectId: row.projectId, key: name, value: value.trim() },
          (args) => setPublicEnvVar({ projectId: row.projectId, ...args }),
          getToken,
        );
        if (refused) return void toast.error(refused);
        saved = true;
        setValue("");
      }
      const result = await answer({ id: row._id, optionId });
      if (result === "expired") setTooLate(true);
      if (result !== "recorded" && saving) toast.success(`Saved ${name}`, "The agent had stopped waiting, so tell it to go on.");
    } catch (error) {
      toast.error(
        errorMessage(error, saved ? `Saved ${name}, but the agent could not be told. Please try again.` : `Unable to send. Please try again.`),
      );
    } finally {
      busy.current = false;
      setSending(undefined);
    }
  };

  return (
    <Item row={row} inChat={inChat}>
      {row.detail ? <Detail text={row.detail} /> : null}
      <Text accessibilityLiveRegion="polite" style={[styles.detail, { color: c.mutedForeground }]}>
        {closed
          ? "The agent stopped waiting. You can still add it under Integrations & env."
          : `Waiting for the value · expires ${formatDeadline(row.expiresAt)}`}
      </Text>
      {!closed && (
        <>
          <Field
            label={`Value for ${name}`}
            accessibilityLabel={`Value for ${name}`}
            hint={
              classifyEnvKey(name) === "public"
                ? "The agent never sees it. Everyone who opens your app can read it, because the name is public."
                : "Stored encrypted with this project. The agent never sees it."
            }
            value={value}
            onChangeText={setValue}
            secureTextEntry
            autoComplete="off"
            textContentType="none"
          />
          <View style={styles.buttons}>
            <Button
              label="Save"
              busy={sending === ENV_VAR_SAVED}
              disabled={!value.trim() || sending !== undefined}
              onPress={() => void send(ENV_VAR_SAVED)}
            />
            <Button
              label="Not now"
              variant="outline"
              busy={sending === ENV_VAR_SKIPPED}
              disabled={sending !== undefined}
              onPress={() => void send(ENV_VAR_SKIPPED)}
            />
          </View>
        </>
      )}
    </Item>
  );
}

/** One approval: what would run and with which values, until when, and the two answers. */
function Approval({ row, lapsed, inChat }: { row: WaitingApproval; lapsed: boolean; inChat: boolean }) {
  const c = useColors();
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
    <Item row={row} inChat={inChat}>
      <Text style={[styles.detail, { color: c.mutedForeground }]}>
        This runs against your real {providerName(row)} data, outside this project. It cannot be undone by
        editing a file or reverting a commit.
      </Text>
      <Detail text={row.argsPreview} />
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
    </Item>
  );
}

const styles = StyleSheet.create({
  section: { marginTop: 8, marginBottom: 8, borderTopWidth: 1, borderBottomWidth: 1 },
  bleed: { marginHorizontal: -16 },
  inChat: { marginTop: 0, marginBottom: 0 },
  chatScroll: { flexGrow: 0, maxHeight: 320 },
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
  option: { minHeight: 44, justifyContent: "center", borderWidth: 1, borderRadius: 6, paddingHorizontal: 12, paddingVertical: 10 },
  optionText: { fontSize: 14, fontFamily: font.medium },
  dim: { opacity: 0.5 },
  text: { flex: 1, minWidth: 0 },
  question: { fontSize: 15, fontFamily: font.medium },
  detail: { fontSize: 12, fontFamily: font.regular, marginTop: 2 },
  note: { fontSize: 14, fontFamily: font.regular, padding: 16 },
  skeletonRow: { padding: 16 },
  skeleton: { height: 44, borderRadius: 4 },
});
