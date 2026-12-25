/** What the live row holds: the text of a running reply's current turn (`liveText.get`). */
interface LiveText {
  turn: number;
  attempt: number;
  /** Characters of the turn's text before `text`: above 0 only for a very long one. */
  start: number;
  text: string;
}

/** A reply's text on screen, and how much of it is shown so far. */
export interface Reveal {
  /** The turn and attempt that write it, "reply" once it is finished, "" for no text. */
  id: string;
  turn: number;
  start: number;
  text: string;
  shown: number;
  /** Steps left to show the rest of a live text in. */
  ticks: number;
  /** Shown while it was being written, so it is already in place when the reply ends. */
  streamed: boolean;
  /** Took the place of an earlier attempt's text. */
  retried: boolean;
}

/** One step of a live text, every so often. */
export const TICK_MS = 50;
/** A write is shown within this many steps: about when the next one arrives. */
export const TICKS = 8;
/** Past this a write is shown at once: each step renders the whole text again. */
export const SMOOTH_CHARS = 8_000;

const NO_TEXT: Reveal = { id: "", turn: -1, start: 0, text: "", shown: 0, ticks: 0, streamed: false, retried: false };

export const showAll = (reveal: Reveal): Reveal =>
  reveal.shown < reveal.text.length ? { ...reveal, shown: reveal.text.length } : reveal;

/**
 * The text after a write; the same object when nothing changed. `before` is
 * null on the first read: text that was there before the page opened shows at once.
 */
export const followLive = (before: Reveal | null, live: LiveText | null): Reveal => {
  // Attempt -1: the turn before ended and this one has written nothing.
  if (!live || live.attempt < 0) return before?.id === "" ? before : NO_TEXT;
  const id = `${live.turn}:${live.attempt}`;
  if (before?.id !== id) {
    const next = {
      ...NO_TEXT,
      id,
      turn: live.turn,
      start: live.start,
      text: live.text,
      ticks: TICKS,
      streamed: true,
      retried: before !== null && before.turn === live.turn && (before.shown > 0 || before.retried),
    };
    return before ? next : showAll(next);
  }
  // The row drops the start of a long text; what was already here stays, so the page keeps its place.
  const kept = live.start - before.start;
  const joins = kept >= 0 && kept <= before.text.length;
  const text = joins ? before.text.slice(0, kept) + live.text : live.text;
  if (text === before.text) return before;
  if (!joins) return { ...before, start: live.start, text, shown: text.length };
  return text.length > SMOOTH_CHARS ? showAll({ ...before, text }) : { ...before, text, ticks: TICKS };
};

/** The finished reply's text. It goes on from live text it continues, and never types out what was read already. */
export const finishReply = (before: Reveal | null, text: string): Reveal => {
  if (before?.id === "reply" && before.text === text) return before;
  const next = { ...NO_TEXT, id: "reply", text };
  if (!before) return showAll(next);
  if (before.id === "reply") {
    return before.shown < before.text.length
      ? { ...next, streamed: before.streamed, shown: Math.min(before.shown, text.length) }
      : { ...showAll(next), streamed: before.streamed };
  }
  const read = before.text.slice(0, before.shown).trimEnd();
  if (!read) return next;
  const at = text.indexOf(read);
  return { ...next, streamed: true, shown: at < 0 ? text.length : at + read.length };
};

/** Shows a little more. */
export const revealMore = (reveal: Reveal): Reveal => {
  const left = reveal.text.length - reveal.shown;
  if (reveal.id === "reply") {
    // Once a frame: one character when close, up to 8 when far behind, so a
    // long reply catches up in seconds rather than minutes.
    return { ...reveal, shown: reveal.shown + Math.min(left, 8, Math.max(1, Math.ceil(left / 40))) };
  }
  return { ...reveal, shown: reveal.shown + Math.ceil(left / Math.max(1, reveal.ticks)), ticks: reveal.ticks - 1 };
};

// A line that means something else until it is whole: a table row, a code fence.
const HALF_LINE = /^\s*(?:\||`{1,3}(?!.*`)|~{3})/;
const TABLE_ROW = /^\s*\|/;
const WHOLE_ROW = /^\s*\|.*\|\s*$/;
// The start of bold text, code or a link, with nothing in it yet. The lookbehind
// keeps a long run of them from being tried at every one.
const BARE_MARK = /(?<![*_~`[])[*_~`[]+$/;

// A chart block still being written: its data is nothing to read, so it shows once it is whole.
const OPEN_CHART = /(^|\n)```chart[^\n]*(?:\n(?!```)[^\n]*)*$/;

/**
 * Text cut off mid-writing, without an end that would change its look with the
 * next characters. Streamdown closes the rest: open code, bold text and links.
 */
const settledPart = (text: string) => {
  const lines = text.split("\n");
  // A whole row under a table's first two shows: the stored text has no final newline to tell it by.
  const row = WHOLE_ROW.test(lines.at(-1)!) && lines.length > 2 && lines.slice(-3, -1).every((line) => TABLE_ROW.test(line))
    && lines.at(-1)!.split("|").length >= lines.at(-2)!.split("|").length;
  if (!row && HALF_LINE.test(lines.at(-1)!)) lines[lines.length - 1] = "";
  // A table's first row reads as plain text until the row under it is there.
  const last = lines.length - 2;
  if (last >= 0 && lines.at(-1) === "" && TABLE_ROW.test(lines[last]) && !TABLE_ROW.test(lines[last - 1] ?? "")) {
    lines.splice(last);
  }
  return lines.join("\n").replace(OPEN_CHART, "$1").replace(BARE_MARK, "");
};

/** The Markdown to show now. */
export const revealedMarkdown = ({ id, start, text, shown, streamed }: Reveal) => {
  const part = text.slice(0, shown);
  if (!streamed || (id === "reply" && shown >= text.length)) return part;
  const settled = settledPart(part);
  if (start === 0) return settled;
  // Only the end of the text is here: say so, and leave out its first, cut line.
  // shortcut: a cut inside a code block shows its rest as prose until the reply ends, store the open fence if that is ever seen.
  const line = settled.indexOf("\n");
  return line < 0 ? `…${settled}` : `…\n\n${settled.slice(line + 1)}`;
};
