"use client";

import { type ComponentProps, lazy, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useReducedMotion } from "motion/react";
import { CodeBlock, type CustomRendererProps } from "streamdown";

import { MessageResponse } from "@/components/ai-elements/message";
import { cn } from "@/lib/utils";

import type { Id } from "../../../../convex/_generated/dataModel";
import { useLiveText } from "../hooks/use-conversations";
import { TICK_MS, finishReply, followLive, revealMore, revealedMarkdown, showAll } from "../live-reply";
import { watchWideBlocks } from "../wide-blocks";

/**
 * Plan replies are checklists (#263). Their checkboxes are display-only, so
 * screen readers skip them and read the step text instead.
 */
const replyComponents = {
  input: ({ node, ...props }: ComponentProps<"input"> & { node?: unknown }) => {
    void node;
    return <input {...props} aria-hidden="true" tabIndex={-1} />;
  },
};

// Constant, like the theme: a new object re-renders every table and code block on each write.
const REPLY_CONTROLS: ComponentProps<typeof MessageResponse>["controls"] = { code: { copy: true, download: false } };
const REPLY_THEME: ComponentProps<typeof MessageResponse>["shikiTheme"] = ["one-dark-pro", "one-light"];

const ChartData = ({ code }: CustomRendererProps) => <CodeBlock code={code} language="json" />;
// Loaded by the first reply with a chart. When that fails, the chart's data shows.
const ChatChart = lazy(() =>
  import("./chat-chart").then(
    (mod) => ({ default: mod.ChatChart }),
    () => ({ default: ChartData }),
  ),
);
const REPLY_PLUGINS: ComponentProps<typeof MessageResponse>["plugins"] = {
  renderers: [{ language: "chart", component: ChatChart }],
};

/**
 * A reply's text: what the agent writes while it runs, then the reply itself,
 * in the same place. The only part of the chat that reads the live text, so a
 * write re-renders nothing else.
 */
export const ReplyText = ({
  projectId,
  messageId,
  running,
  text,
  className,
}: {
  projectId: Id<"projects">;
  messageId: Id<"messages">;
  running: boolean;
  /** The ended reply's text. */
  text: string;
  /** For a reply that appears whole once it ends. */
  className?: string;
}) => {
  const live = useLiveText(running ? { projectId, messageId } : null);
  const instant = useReducedMotion();
  // Null until the live text first loads. A reply already ended on mount (history) shows in full.
  const [reveal, setReveal] = useState(() => (running ? null : finishReply(null, text)));
  let next = reveal;
  if (!running) next = finishReply(reveal, text);
  else if (live !== undefined) next = followLive(reveal, live);
  if (next && instant) next = showAll(next);
  if (next !== reveal) setReveal(next);

  useEffect(() => {
    if (!reveal || reveal.shown >= reveal.text.length) return;
    const more = () => setReveal((current) => current && revealMore(current));
    if (reveal.id === "reply") {
      const frame = requestAnimationFrame(more);
      return () => cancelAnimationFrame(frame);
    }
    const timer = setTimeout(more, TICK_MS);
    return () => clearTimeout(timer);
  }, [reveal]);

  // A new attempt starts over: hold the space its text replaces, so the page doesn't jump.
  const box = useRef<HTMLDivElement>(null);
  const height = useRef(0);
  const retried = next?.retried ?? false;
  useLayoutEffect(() => {
    const element = box.current;
    if (element) element.style.minHeight = retried ? element.style.minHeight || `${height.current}px` : "";
    height.current = element?.offsetHeight ?? 0;
  }, [reveal, retried]);

  const markdown = next ? revealedMarkdown(next) : "";
  const shown = Boolean(markdown) || retried;
  useEffect(() => watchWideBlocks(box.current), [shown]);
  if (!shown) return null;
  return (
    // The transcript is a log, which reads out what is added to it: not every write.
    <div ref={box} data-message-text aria-live={next?.streamed ? "off" : undefined}>
      <MessageResponse
        className={cn("chat-prose", !next?.streamed && className)}
        controls={REPLY_CONTROLS}
        shikiTheme={REPLY_THEME}
        components={replyComponents}
        plugins={REPLY_PLUGINS}
      >
        {markdown}
      </MessageResponse>
      {next?.streamed && (
        <p role="status" className="sr-only">
          {running ? "" : "Reply ended"}
        </p>
      )}
    </div>
  );
};
