"use client";

import Link from "next/link";
import { useId, useRef, useState, type FormEvent, type KeyboardEvent } from "react";

import { Glyph } from "@/components/glyph/glyph";
import type { GlyphName } from "@/components/glyph/glyphs";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export interface NeedsYouCardProps {
  question: string;
  /** Plain extra line, such as the command that waits for approval. Shown in mono, wraps, never truncated. */
  detail?: string;
  options?: { id: string; label: string }[]; // up to 9 get a number key
  /** Shows a text field for an own answer. */
  allowText?: boolean;
  creditsSpent?: number;
  source?: { botName?: string; projectName?: string; href?: string };
  /** Set when the card can no longer be answered: "Answered", "Expired", "Run stopped". */
  closed?: string;
  onAnswer: (answer: { optionId: string } | { text: string }) => void | Promise<void>;
}

export function creditsSpentLabel(creditsSpent: number): string {
  return creditsSpent === 1 ? "1 credit spent" : `${creditsSpent} credits spent`;
}

export function glyphForClosed(closed: string): GlyphName {
  if (closed === "Run stopped") return "stopped";
  if (closed === "Answered") return "done";
  return "waiting";
}

/** Index of the option a number key should pick, or null when the key must be ignored. */
export function numberKeyOptionIndex(input: {
  key: string;
  optionCount: number;
  focusInsideCard: boolean;
  typingInField: boolean;
  modifierKey: boolean;
  composing: boolean;
}): number | null {
  if (!input.focusInsideCard || input.typingInField || input.modifierKey || input.composing) return null;
  if (input.key.length !== 1 || input.key < "1" || input.key > "9") return null;
  const index = Number(input.key) - 1;
  if (index >= Math.min(input.optionCount, 9)) return null;
  return index;
}

export function trimmedTextAnswer(value: string): string | null {
  const text = value.trim();
  return text ? text : null;
}

/** Sends one answer. Calls while it is pending or after it was accepted are skipped; a failed one can be sent again. */
export function createSendOnce() {
  let taken = false;
  return {
    async run(fn: () => void | Promise<void>): Promise<"skipped" | "ok" | "error"> {
      if (taken) return "skipped";
      taken = true;
      try {
        await fn();
        return "ok";
      } catch {
        taken = false;
        return "error";
      }
    },
  };
}

const sourceText = (source: NonNullable<NeedsYouCardProps["source"]>) =>
  [source.botName, source.projectName].filter(Boolean).join(" · ");

/** Stays locked once an answer is accepted, so give each question its own React `key`. */
export function NeedsYouCard({
  question,
  detail,
  options,
  allowText,
  creditsSpent,
  source,
  closed,
  onAnswer,
}: NeedsYouCardProps) {
  const questionId = useId();
  const sendOnce = useRef(createSendOnce());
  const card = useRef<HTMLElement>(null);
  const [sent, setSent] = useState(false);
  const [failed, setFailed] = useState(false);
  const [text, setText] = useState("");
  const locked = Boolean(closed) || sent;
  const sourceLine = source ? sourceText(source) : "";

  const send = async (answer: { optionId: string } | { text: string }) => {
    if (closed) return;
    const result = await sendOnce.current.run(async () => {
      setFailed(false);
      setSent(true);
      await onAnswer(answer);
    });
    if (result !== "error") return;
    setSent(false);
    setFailed(true);
    // Disabling the pressed button dropped focus, and the number keys only work inside the card.
    if (document.activeElement === document.body) card.current?.focus();
  };

  const onCardKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (locked) return;
    const index = numberKeyOptionIndex({
      key: event.key,
      optionCount: options?.length ?? 0,
      focusInsideCard: true,
      typingInField: event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement,
      modifierKey: event.ctrlKey || event.metaKey || event.altKey,
      composing: event.nativeEvent.isComposing,
    });
    if (index === null || !options) return;
    event.preventDefault();
    void send({ optionId: options[index].id });
  };

  const onTextSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (locked) return;
    const answer = trimmedTextAnswer(text);
    if (!answer) return;
    void send({ text: answer });
  };

  return (
    <section
      ref={card}
      aria-labelledby={questionId}
      tabIndex={-1}
      onKeyDown={onCardKeyDown}
      className="flex w-full min-w-0 flex-col gap-3 rounded-xl border border-border bg-card p-4 text-card-foreground outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
    >
      <div className="flex min-w-0 flex-col gap-1">
        <div className="flex min-w-0 items-center gap-2 text-sm text-muted-foreground">
          <Glyph name={closed ? glyphForClosed(closed) : "needsYou"} size={16} />
          <span>{closed ?? "Needs you"}</span>
        </div>
        {sourceLine ? (
          source?.href ? (
            <Link href={source.href} className="text-sm break-words text-muted-foreground underline-offset-4 hover:underline">
              {sourceLine}
            </Link>
          ) : (
            <p className="text-sm break-words text-muted-foreground">{sourceLine}</p>
          )
        ) : null}
      </div>

      <h2 id={questionId} className="text-base font-medium break-words">
        {question}
      </h2>

      {detail ? (
        <p className="font-mono text-sm break-words whitespace-pre-wrap text-muted-foreground">{detail}</p>
      ) : null}

      {options && options.length > 0 ? (
        <div className="flex flex-col gap-2">
          {options.map((option, index) => (
            <Button
              key={option.id}
              type="button"
              variant="outline"
              disabled={locked}
              onClick={() => void send({ optionId: option.id })}
              className="h-auto min-h-10 w-full justify-between gap-3 whitespace-normal px-3 py-2 text-left font-normal shadow-none transition-none active:transform-none disabled:opacity-100 disabled:text-muted-foreground"
            >
              <span className="min-w-0 break-words">{option.label}</span>
              {index < 9 ? (
                <span className="shrink-0 text-muted-foreground" aria-hidden="true">
                  {index + 1}
                </span>
              ) : null}
            </Button>
          ))}
        </div>
      ) : null}

      {allowText ? (
        <form onSubmit={onTextSubmit}>
          <Input
            value={text}
            onChange={(event) => setText(event.target.value)}
            disabled={locked}
            aria-label="Your answer"
            placeholder="Your answer"
            className="h-10 shadow-none transition-none disabled:opacity-100 disabled:text-muted-foreground"
          />
        </form>
      ) : null}

      {failed ? (
        <p role="alert" className="text-sm text-foreground">
          Your answer was not sent. Try again.
        </p>
      ) : null}

      {creditsSpent !== undefined ? (
        <p className="text-sm text-muted-foreground">{creditsSpentLabel(creditsSpent)}</p>
      ) : null}
    </section>
  );
}
