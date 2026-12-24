import { type PointerEvent, useCallback, useEffect, useRef, useState } from "react";
import { PencilIcon } from "lucide-react";
import { toast } from "sonner";

import { type PromptInputFile, usePromptInputAttachments } from "@/components/ai-elements/prompt-input";
import { DrawnMark, type Point } from "@/components/drawn-mark";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";

import { type PictureMark, type PictureNote, drawMarks, markBetween, markLine, nextNoteNumber, noteLines } from "../picture-notes";
import { appendChatDraftText, readChatDraft } from "../store/chat-drafts";

const MAX_NOTE_LENGTH = 500;

/** An attached picture to put pins and boxes on, each with a short note. */
const PictureMarkup = ({
  url,
  name,
  type,
  firstNumber,
  onDone,
  onClose,
}: {
  url: string;
  name: string;
  type: string;
  firstNumber: number;
  /** With the picture the marks are drawn into, and the lines for the message. */
  onDone: (picture: File, notes: string) => void;
  onClose: () => void;
}) => {
  const imageRef = useRef<HTMLImageElement>(null);
  const [shown, setShown] = useState({ width: 0, height: 0 });
  const [notes, setNotes] = useState<PictureNote[]>([]);
  const [from, setFrom] = useState<Point | null>(null);
  /** The mark being drawn, or waiting for its note. */
  const [mark, setMark] = useState<PictureMark | null>(null);
  const [text, setText] = useState("");
  const [saving, setSaving] = useState(false);
  const writing = mark !== null && from === null;

  const measure = useCallback(() => {
    const image = imageRef.current;
    if (image) setShown({ width: image.clientWidth, height: image.clientHeight });
  }, []);
  useEffect(() => {
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [measure]);

  const pointOf = (event: PointerEvent) => {
    const layer = event.currentTarget.getBoundingClientRect();
    return { x: event.clientX - layer.left, y: event.clientY - layer.top };
  };
  const start = (event: PointerEvent<HTMLDivElement>) => {
    // A note being written is never lost to a stray click.
    if (event.button !== 0 || !event.isPrimary || saving || !shown.width || (mark && text.trim())) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    const point = pointOf(event);
    setFrom(point);
    setMark(markBetween(point, point, shown));
  };
  const discard = () => {
    setFrom(null);
    setMark(null);
    setText("");
  };
  const addNote = () => {
    const note = text.trim();
    if (!mark || !note) return;
    setNotes([...notes, { mark, text: note }]);
    discard();
  };

  const finish = async () => {
    const image = imageRef.current;
    if (!image) return;
    setSaving(true);
    try {
      const style = getComputedStyle(image);
      const picture = await drawMarks(image, notes.map((note) => note.mark), {
        firstNumber,
        shown,
        name,
        type,
        colors: { mark: style.getPropertyValue("--brand") || "#1f6fd0", number: style.getPropertyValue("--brand-foreground") || "#fff" },
      });
      onDone(picture, noteLines(notes, firstNumber));
    } catch {
      setSaving(false);
      toast.error("Couldn't draw on this picture. Try again, or attach it as PNG.");
    }
  };

  return (
    <Dialog open onOpenChange={(open) => !open && !saving && onClose()}>
      <DialogContent
        className="max-h-[calc(100dvh-24px)] overflow-y-auto sm:max-w-3xl"
        // Esc drops the open note first, then leaves. A click outside never loses notes.
        onEscapeKeyDown={(event) => {
          if (!mark) return;
          event.preventDefault();
          discard();
        }}
        onInteractOutside={(event) => (mark || notes.length > 0) && event.preventDefault()}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          document.querySelector<HTMLTextAreaElement>(".chat-composer textarea")?.focus();
        }}
      >
        <DialogHeader>
          <DialogTitle>Mark up the picture</DialogTitle>
          <DialogDescription role="status">
            {notes.length === 0
              ? "Click a spot or drag a box, then write a note."
              : `${notes.length} ${notes.length === 1 ? "note" : "notes"} on the picture. Add another, or press Done.`}
          </DialogDescription>
        </DialogHeader>
        <div className="relative mx-auto w-fit max-w-full overflow-hidden rounded-md border">
          {/* eslint-disable-next-line @next/next/no-img-element -- a local blob: URL */}
          <img ref={imageRef} src={url} alt={name} onLoad={measure} draggable={false} className="block max-h-[55dvh] max-w-full" />
          <div
            data-testid="picture-markup"
            className="absolute inset-0 cursor-crosshair touch-none select-none"
            onPointerDown={start}
            onPointerMove={(event) => from && setMark(markBetween(from, pointOf(event), shown))}
            onPointerUp={() => setFrom(null)}
            onPointerCancel={discard}
          >
            {notes.map((note, index) => (
              <DrawnMark key={index} points={markLine(note.mark, shown)} number={firstNumber + index} />
            ))}
            {mark && <DrawnMark points={markLine(mark, shown)} />}
          </div>
        </div>
        {writing ? (
          <div className="flex flex-col gap-3">
            <Input
              autoFocus
              aria-label="Note for this part of the picture"
              placeholder="What should change here?"
              maxLength={MAX_NOTE_LENGTH}
              value={text}
              onChange={(event) => setText(event.target.value)}
              // No form: its submit would reach the message box around this and send.
              onKeyDown={(event) => {
                if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
                event.preventDefault();
                addNote();
              }}
            />
            <div className="flex justify-end gap-2">
              <Button type="button" variant="ghost" onClick={discard}>Cancel note</Button>
              <Button type="button" disabled={!text.trim()} onClick={addNote}>Add note</Button>
            </div>
          </div>
        ) : (
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" disabled={saving} onClick={onClose}>Cancel</Button>
            <Button type="button" disabled={saving || notes.length === 0} onClick={() => void finish()}>Done</Button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
};

/** On a picture's chip: opens it to be marked. The marked picture takes its place, and the notes go below the text. */
export const MarkUpButton = ({ file, draftKey }: { file: PromptInputFile; draftKey: string }) => {
  const { add, remove } = usePromptInputAttachments();
  const [open, setOpen] = useState(false);
  const name = file.filename || "Image";

  return (
    <>
      <button
        type="button"
        aria-label={`Mark up ${name}`}
        title="Draw on this picture"
        onClick={() => setOpen(true)}
        className="grid h-full w-8 shrink-0 place-items-center text-muted-foreground outline-hidden transition-colors duration-150 hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset max-md:w-11 pointer-coarse:w-11"
      >
        <PencilIcon className="size-4" aria-hidden />
      </button>
      {open && (
        <PictureMarkup
          url={file.url}
          name={name}
          type={file.mediaType}
          firstNumber={nextNoteNumber(readChatDraft(draftKey).text)}
          onClose={() => setOpen(false)}
          onDone={(picture, notes) => {
            // Removed first, so it also fits when the message has the most pictures.
            remove(file.id);
            add([picture]);
            appendChatDraftText(draftKey, notes);
          }}
        />
      )}
    </>
  );
};
