"use client";

import { type PointerEvent, type RefObject, useEffect, useEffectEvent, useRef, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { MAX_SELECTED_ELEMENTS, type SelectedElement, selectedElementSchema } from "@/features/conversations/selected-elements";
import { addChatNote } from "@/features/conversations/store/chat-drafts";
import { cn } from "@/lib/utils";

import { areaInFrame, areaOf, pickArea } from "../utils/preview-area";

type Point = { x: number; y: number };

const MAX_NOTE_LENGTH = 500;
/** The note's card and the space around it, to keep it on the preview. */
const CARD = { width: 304, height: 136, gap: 12 };

/** A drawn line, light under dark so it shows on any app, or a pin, with the note's number. */
const Mark = ({ points, number }: { points: Point[]; number?: number }) => {
  const { x, y, width, height } = areaOf(points);
  const isPin = width + height === 0;
  const line = points.map((point) => `${point.x},${point.y}`).join(" ");
  return (
    <>
      {!isPin && (
        <svg aria-hidden="true" className="pointer-events-none absolute inset-0 size-full fill-none" strokeLinecap="round" strokeLinejoin="round">
          <polyline points={line} className="stroke-white" strokeWidth={6} />
          <polyline points={line} className="stroke-brand" strokeWidth={3} />
        </svg>
      )}
      {(number || isPin) && (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute flex size-6 -translate-1/2 items-center justify-center rounded-full border-2 border-white bg-brand text-xs font-medium text-brand-foreground"
          style={{ left: Math.max(x, CARD.gap), top: Math.max(y, CARD.gap) }}
        >
          {number}
        </span>
      )}
    </>
  );
};

/**
 * Laid over the running app: circle an area or click a spot, then write a note on it. Each note
 * goes into the message box, with the element it is about attached. The app is another origin,
 * so its bridge says which element that is, and it can't be scrolled or used meanwhile.
 */
export const PreviewNotes = ({
  frameRef,
  previewUrl,
  onClose,
}: {
  frameRef: RefObject<HTMLIFrameElement | null>;
  previewUrl: string;
  /** With the number of notes added. */
  onClose: (added: number) => void;
}) => {
  const layerRef = useRef<HTMLDivElement>(null);
  const [notes, setNotes] = useState<Point[][]>([]);
  const [line, setLine] = useState<Point[] | null>(null);
  const [isDrawing, setIsDrawing] = useState(false);
  /** Undefined while the app is asked, null when it doesn't answer. */
  const [element, setElement] = useState<SelectedElement | null | undefined>();
  const [text, setText] = useState("");
  /** The layer's size when the line ended, to keep the note's card on it. */
  const [room, setRoom] = useState({ width: 0, height: 0 });
  /** The latest line; an answer for an earlier one is dropped. */
  const lineId = useRef(0);

  const discard = () => {
    lineId.current += 1;
    setLine(null);
    setIsDrawing(false);
    setText("");
  };

  // Esc drops the open note first, then leaves.
  const onKeyDown = useEffectEvent((event: KeyboardEvent) => {
    if (event.key !== "Escape") return;
    if (line) discard();
    else onClose(notes.length);
  });
  useEffect(() => {
    const listener = (event: KeyboardEvent) => onKeyDown(event);
    window.addEventListener("keydown", listener);
    return () => window.removeEventListener("keydown", listener);
  }, []);

  const pointOf = (event: PointerEvent) => {
    const layer = event.currentTarget.getBoundingClientRect();
    return { x: event.clientX - layer.left, y: event.clientY - layer.top };
  };

  const startLine = (event: PointerEvent<HTMLDivElement>) => {
    // A note being written is never lost to a stray click.
    if (event.button !== 0 || !event.isPrimary || (line && text.trim())) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    lineId.current += 1;
    setLine([pointOf(event)]);
    setElement(undefined);
    setIsDrawing(true);
  };

  const endLine = () => {
    if (!isDrawing || !line) return;
    setIsDrawing(false);
    const frame = frameRef.current;
    const layer = layerRef.current?.getBoundingClientRect();
    if (!frame?.contentWindow || !layer) return setElement(null);
    setRoom(layer);
    const id = lineId.current;
    const area = areaOf(line);
    void pickArea(
      frame.contentWindow,
      previewUrl,
      areaInFrame({ ...area, x: area.x + layer.left, y: area.y + layer.top }, frame),
    ).then((picked) => {
      if (id === lineId.current) setElement(picked && selectedElementSchema.parse(picked));
    });
  };

  const addNote = () => {
    const note = text.trim();
    if (!line || !element || !note) return;
    if (!addChatNote(element, note)) {
      toast.error(`You can attach up to ${MAX_SELECTED_ELEMENTS} elements`);
      return;
    }
    setNotes([...notes, line]);
    discard();
  };

  const cardPosition = () => {
    if (!line || isDrawing) return null;
    const area = areaOf(line);
    const keepOn = (at: number, size: number, max: number) => Math.max(CARD.gap, Math.min(at, max - size - CARD.gap));
    return {
      left: keepOn(area.x, CARD.width, room.width),
      top: keepOn(area.y + area.height + CARD.gap, CARD.height, room.height),
    };
  };
  const cardAt = cardPosition();

  return (
    <div className="absolute inset-0 z-30 overflow-hidden" role="group" aria-label="Notes on the preview">
      <div
        ref={layerRef}
        data-testid="preview-notes"
        className="absolute inset-0 cursor-crosshair touch-none select-none"
        onPointerDown={startLine}
        onPointerMove={(event) => {
          if (!isDrawing) return;
          const point = pointOf(event);
          setLine((points) => points && [...points, point]);
        }}
        onPointerUp={endLine}
        onPointerCancel={discard}
      >
        {notes.map((points, index) => <Mark key={index} points={points} number={index + 1} />)}
        {line && <Mark points={line} />}
      </div>

      {cardAt && (
        <form
          className="absolute flex max-w-[calc(100%-24px)] flex-col gap-3 rounded-xl border bg-popover p-4 text-popover-foreground shadow-lg"
          style={{ ...cardAt, width: CARD.width }}
          onSubmit={(event) => {
            event.preventDefault();
            addNote();
          }}
        >
          <Input
            autoFocus
            aria-label="Note for this part of the app"
            placeholder="What should change here?"
            maxLength={MAX_NOTE_LENGTH}
            value={text}
            onChange={(event) => setText(event.target.value)}
          />
          {element === null && (
            <p role="alert" className="text-xs text-muted-foreground">
              Can&apos;t tell what is here. Draw on the app itself, or restart the preview and try again.
            </p>
          )}
          <div className="flex justify-end gap-2">
            <Button type="button" size="sm" variant="ghost" onClick={discard}>Cancel</Button>
            <Button type="submit" size="sm" disabled={!element || !text.trim()}>Add note</Button>
          </div>
        </form>
      )}

      <div
        className={cn(
          "absolute bottom-4 left-1/2 flex w-max max-w-[calc(100%-24px)] -translate-x-1/2 items-center gap-4 rounded-xl border bg-popover py-2.5 pr-2.5 pl-4 text-sm text-popover-foreground shadow-lg",
          line && "hidden",
        )}
      >
        <p role="status">
          {notes.length === 0
            ? "Circle an area or click a spot, then write a note."
            : `${notes.length} ${notes.length === 1 ? "note" : "notes"} in your message. Add another, or send it from the chat.`}
        </p>
        <Button size="sm" variant="outline" onClick={() => onClose(notes.length)}>Done</Button>
      </div>
    </div>
  );
};
