import * as Clipboard from "expo-clipboard";
import { Image } from "expo-image";
import { type ReactNode, useEffect, useState } from "react";
import { type ImageStyle, Pressable, ScrollView, StyleSheet, Text, type TextStyle, View, useColorScheme } from "react-native";
import { Renderer, useMarkdown } from "react-native-marked";
import Animated, { useReducedMotion } from "react-native-reanimated";

import type { Doc } from "../../../convex/_generated/dataModel";
import { AgentRun } from "@/components/agent-run";
import { monoLabel } from "@/components/grid";
import { BookOpen, Check, Copy, Hammer, ListChecks, RotateCcw, Undo2 } from "@/components/icons";
import { Logo } from "@/components/logo";
import { EndingCard, StuckCard } from "@/components/run-cards";
import { splitAttachedFiles } from "@/lib/attached-files";
import { canBuildPlan, replyEnding, replyParts } from "@/lib/chat-reply";
import { timeAgo } from "@/lib/format";
import { fadeUp } from "@/lib/motion";
import {
  type EndingAction,
  type RunCredits,
  formatDuration,
  isPlanReply,
  sanitizeAgentText,
  splitSlashSkills,
  stuckFilePath,
} from "@/lib/shared";
import { type Colors, font, radius, useColors } from "@/lib/theme";

/**
 * The user's message: a `YOU · time` label, then images above a card on the right.
 * Leading `/name` tokens that name an enabled skill show as chips.
 */
export function UserMessage({
  content,
  imageUrls = [],
  skillNames,
  animate = false,
  time,
}: {
  content: string;
  imageUrls?: string[];
  /** When it was sent; unset while it is still sending. */
  time?: number;
  skillNames?: ReadonlySet<string>;
  /** Fades up on mount: a message that arrived while the chat was open. */
  animate?: boolean;
}) {
  const c = useColors();
  const { names, rest } = splitSlashSkills(content);
  const skills = names.filter((name) => skillNames?.has(name));
  // Tokens that name no enabled skill stay in the text as typed.
  // Attached files stand by their names, their text folded, as on the web.
  const { files, text } = splitAttachedFiles(
    skills.length ? names.filter((name) => !skillNames?.has(name)).map((name) => `/${name} `).join("") + rest : content,
  );

  return (
    <Animated.View entering={animate ? fadeUp() : undefined} style={styles.user}>
      <Text style={[monoLabel, { color: c.mutedForeground }]}>{time ? `You · ${timeAgo(time)}` : "You"}</Text>
      {imageUrls.length > 0 && (
        <View style={styles.images}>
          {imageUrls.map((url) => (
            <Image key={url} source={url} style={[styles.image, { borderColor: c.border }]} contentFit="cover" />
          ))}
        </View>
      )}
      {files.map((file, index) => (
        <AttachedFile key={index} {...file} />
      ))}
      {(text.trim() || skills.length > 0) && (
        <View style={[styles.bubble, { backgroundColor: c.card, borderColor: c.border }]}>
          {skills.length > 0 && (
            <View style={styles.skills}>
              {skills.map((name) => (
                <View key={name} style={[styles.skill, { borderColor: c.border, backgroundColor: c.muted }]}>
                  <BookOpen size={11} color={c.foreground} />
                  <Text style={[styles.skillText, { color: c.foreground }]}>/{name}</Text>
                </View>
              ))}
            </View>
          )}
          {text.trim() ? <Text style={[styles.userText, { color: c.foreground }]}>{text}</Text> : null}
        </View>
      )}
    </Animated.View>
  );
}

function AttachedFile({ name, text }: { name: string; text: string }) {
  const c = useColors();
  const [open, setOpen] = useState(false);
  return (
    <View style={[styles.file, { backgroundColor: c.muted, borderColor: c.border }]}>
      <Pressable
        onPress={() => setOpen((value) => !value)}
        accessibilityRole="button"
        accessibilityLabel={`Attached file ${name}`}
        accessibilityState={{ expanded: open }}
        style={styles.fileName}
      >
        <Text style={[styles.skillText, { color: c.mutedForeground }]} numberOfLines={1} ellipsizeMode="middle">
          {name} {open ? "▾" : "▸"}
        </Text>
      </Pressable>
      {open && (
        <ScrollView nestedScrollEnabled style={[styles.fileBody, { borderColor: c.border }]}>
          <Text selectable style={[styles.fileText, { color: c.foreground }]}>{text}</Text>
        </ScrollView>
      )}
    </View>
  );
}

/**
 * Reveals text a few characters per frame, like the web's useTypewriter, so a
 * reply that arrives while the user watches types out. Off: full text.
 */
const useTypewriter = (text: string, animate: boolean) => {
  const [shown, setShown] = useState(animate ? 0 : text.length);
  useEffect(() => {
    if (shown >= text.length) return;
    const frame = requestAnimationFrame(() =>
      setShown((s) => Math.min(text.length, s + Math.min(8, Math.max(1, Math.ceil((text.length - s) / 40))))),
    );
    return () => cancelAnimationFrame(frame);
  }, [shown, text.length]);
  return animate ? text.slice(0, shown) : text;
};

const isWebUrl = (href: string) => /^https?:\/\//i.test(href);

/** Agent output is untrusted: only http(s) links open; other schemes render as plain text. */
class WebLinksRenderer extends Renderer {
  link(children: string | ReactNode[], href: string, styles?: TextStyle, title?: string) {
    return isWebUrl(href) ? super.link(children, href, styles, title) : this.text(children, styles);
  }
  linkImage(href: string, imageUrl: string, alt?: string, style?: ImageStyle, title?: string) {
    return isWebUrl(href) ? super.linkImage(href, imageUrl, alt, style, title) : this.image(imageUrl, alt, style, title);
  }
}

function Reply({ content }: { content: string }) {
  const c = useColors();
  const scheme = useColorScheme();
  const [renderer] = useState(() => new WebLinksRenderer());
  const elements = useMarkdown(content, {
    renderer,
    colorScheme: scheme === "light" ? "light" : "dark",
    theme: { colors: { text: c.foreground, link: c.brandText, code: c.muted, border: c.border } },
    styles: {
      text: { fontFamily: font.regular, fontSize: 15, lineHeight: 24, color: c.foreground },
      strong: { fontFamily: font.semibold },
      h1: { fontFamily: font.semibold, fontSize: 20 },
      h2: { fontFamily: font.semibold, fontSize: 18 },
      h3: { fontFamily: font.semibold, fontSize: 16 },
      codespan: { fontFamily: "monospace", fontSize: 13, backgroundColor: c.muted },
      codeText: { fontFamily: "monospace", fontSize: 12.5, color: c.foreground },
      code: { backgroundColor: c.card, borderRadius: radius.md, padding: 12 },
    },
  });
  return <View style={styles.reply}>{elements}</View>;
}

function IconAction({ label, onPress, children }: { label: string; onPress: () => void; children: ReactNode }) {
  return (
    <Pressable
      onPress={onPress}
      hitSlop={8}
      accessibilityLabel={label}
      style={({ pressed }) => [styles.action, pressed && styles.pressed]}
    >
      {children}
    </Pressable>
  );
}

function CopyAction({ text, c }: { text: string; c: Colors }) {
  const [copied, setCopied] = useState(false);
  return (
    <IconAction
      label={copied ? "Copied" : "Copy"}
      onPress={async () => {
        await Clipboard.setStringAsync(text);
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      }}
    >
      {copied ? <Check size={14} color={c.mutedForeground} /> : <Copy size={14} color={c.mutedForeground} />}
    </IconAction>
  );
}

/**
 * An assistant turn, like the web's AssistantMessage: the agent run, then the
 * reply once it completes, with copy, retry and restore. A plan-mode reply is
 * badged and offers "Build this plan". Text passes through sanitizeAgentText.
 */
export function AssistantMessage({
  message,
  isLast,
  pathOf,
  onOpenFile,
  onRetry,
  onRestore,
  onBuildPlan,
  lead = false,
  credits,
  forgotten,
  running,
  onEnding,
  stuckRetry,
  onDiagnose,
}: {
  message: Doc<"messages">;
  isLast: boolean;
  pathOf?: (fileId: string) => string | undefined;
  onOpenFile?: (path: string) => void;
  /** Unset in a bot's chat, which nothing here sends to. */
  onRetry?: () => void;
  credits?: RunCredits;
  /** The agent's memory was cleared after this reply. */
  forgotten?: boolean;
  /** A run is going in this project. */
  running?: boolean;
  /** Does what the ending card's button says. True once it sent a message. */
  onEnding?: (action: EndingAction) => Promise<boolean>;
  stuckRetry?: { label: string; costUsd: readonly [number, number]; onRetry: () => Promise<boolean> };
  onDiagnose?: () => void;
  /** Set when a checkpoint was taken before this run. */
  onRestore?: () => void;
  onBuildPlan?: () => void;
  /** A lead chat's reply: its plan is not built from here. */
  lead?: boolean;
}) {
  const c = useColors();
  const status = message.status ?? "completed";
  const { steps, keptText, note } = replyParts(message);
  const content = sanitizeAgentText(message.content, pathOf);
  // It takes what it says out of the reply's text.
  const ending = isLast && onEnding ? replyEnding(message, content, credits, forgotten) : null;
  const reply = ending?.rest ?? content;
  const reduceMotion = useReducedMotion();
  // Seen running: the reply types out once it completes. History stays still.
  const [startedProcessing] = useState(status === "processing");
  const shown = useTypewriter(reply, startedProcessing && !reduceMotion);
  const isPlan = message.mode === "plan" && isPlanReply(content);
  // The run's label already reads "Codenaya · model" (or the key's provider), as on the web.
  const meta = [
    message.runModel?.label ?? "Codenaya",
    message.completedAt && formatDuration(message.completedAt - message._creationTime),
  ]
    .filter(Boolean)
    .join(" · ");

  const restore = onRestore && status !== "processing" && (
    <IconAction label="Restore to before this run" onPress={onRestore}>
      <Undo2 size={14} color={c.mutedForeground} />
    </IconAction>
  );

  const endedCard = ending && onEnding && (
    <EndingCard
      text={ending.text}
      done={ending.done}
      action={ending.action}
      disabled={running}
      onAct={() => onEnding(ending.action)}
    />
  );

  return (
    // Seen running: it settles in. A reply loaded from history stays still.
    <Animated.View entering={startedProcessing ? fadeUp() : undefined} style={styles.assistant}>
      {/* While it runs, the run's live line stands alone. */}
      {status !== "processing" && (
        <View style={styles.meta}>
          <Logo size={13} wordmark={false} />
          <Text style={[monoLabel, styles.flex, { color: c.mutedForeground }]} numberOfLines={1}>
            {meta}
          </Text>
        </View>
      )}
      {(status === "processing" || steps.length > 0 || message.todos) && (
        <AgentRun
          steps={steps}
          todos={message.todos}
          status={status}
          defaultOpen={startedProcessing}
          onOpenFile={onOpenFile}
        />
      )}
      {keptText ? <Reply content={keptText} /> : null}
      {/* The card says it better, where there is one. */}
      {status === "cancelled" && endedCard
        ? endedCard
        : note
          ? <Text style={[styles.muted, { color: c.mutedForeground }]}>{note}</Text>
          : null}
      {/* A stopped run may still have changed files. */}
      {status === "cancelled" && restore && <View style={styles.actions}>{restore}</View>}
      {status === "completed" && content ? (
        <>
          {isPlan && (
            <View style={[styles.planBadge, { borderColor: c.border }]}>
              <ListChecks size={12} color={c.mutedForeground} />
              <Text style={[monoLabel, { color: c.mutedForeground }]}>Plan</Text>
            </View>
          )}
          <Reply content={shown} />
          {endedCard}
          {message.stuck && (
            <StuckCard
              stuck={message.stuck}
              filePath={pathOf && stuckFilePath(message.stuck, pathOf)}
              retry={isLast && stuckRetry ? { ...stuckRetry, disabled: Boolean(running) } : undefined}
              onDiagnose={isLast ? onDiagnose : undefined}
              onRestore={onRestore}
              onOpenFile={onOpenFile}
            />
          )}
          {isLast && onBuildPlan && canBuildPlan(message, lead) && (
            <Pressable onPress={onBuildPlan} style={[styles.build, { backgroundColor: c.brand }]}>
              <Hammer size={14} color={c.brandForeground} />
              <Text style={[monoLabel, styles.buildText, { color: c.brandForeground }]}>Build this plan</Text>
            </Pressable>
          )}
          <View style={styles.actions}>
            <CopyAction text={content} c={c} />
            {isLast && onRetry && ending?.action.kind !== "retry" && (
              <IconAction label="Retry" onPress={onRetry}>
                <RotateCcw size={14} color={c.mutedForeground} />
              </IconAction>
            )}
            {restore}
            {restore && <Text style={[monoLabel, { color: c.mutedForeground }]}>Checkpoint saved</Text>}
          </View>
        </>
      ) : null}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  user: { alignItems: "flex-end", gap: 8 },
  images: { flexDirection: "row", flexWrap: "wrap", justifyContent: "flex-end", gap: 6 },
  image: { width: 80, height: 80, borderRadius: 6, borderWidth: 1 },
  bubble: { maxWidth: "88%", borderWidth: 1, borderRadius: 6, paddingHorizontal: 14, paddingVertical: 11, gap: 6 },
  skills: { flexDirection: "row", flexWrap: "wrap", gap: 4 },
  skill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    borderWidth: 1,
    borderRadius: 6,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  skillText: { fontSize: 12, fontFamily: font.medium },
  file: { maxWidth: "88%", borderWidth: 1, borderRadius: 6 },
  fileName: { minHeight: 40, justifyContent: "center", paddingHorizontal: 10 },
  fileBody: { maxHeight: 280, borderTopWidth: 1, paddingHorizontal: 10, paddingVertical: 8 },
  fileText: { fontSize: 12, lineHeight: 18, fontFamily: font.mono },
  userText: { fontSize: 15, lineHeight: 23, fontFamily: font.regular },
  assistant: { gap: 12 },
  meta: { flexDirection: "row", alignItems: "center", gap: 8 },
  reply: { gap: 4 },
  muted: { fontSize: 14, fontFamily: font.regular },
  actions: { flexDirection: "row", alignItems: "center", gap: 14, marginTop: -4 },
  action: { padding: 2 },
  pressed: { opacity: 0.5 },
  planBadge: {
    alignSelf: "flex-start",
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    borderWidth: 1,
    borderRadius: 6,
    paddingHorizontal: 6,
    paddingVertical: 2,
    marginBottom: -4,
  },
  build: {
    alignSelf: "flex-start",
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    borderRadius: 6,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  buildText: { fontSize: 11, fontFamily: font.monoMedium },
});
