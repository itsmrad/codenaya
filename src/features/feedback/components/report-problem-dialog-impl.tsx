"use client";

import { useEffect, useRef, useState } from "react";
import { useMutation } from "convex/react";
import { XIcon } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import {
  CHAT_IMAGE_TYPES,
  MAX_CHAT_IMAGE_BYTES,
  isChatImageType,
} from "@/features/conversations/chat-images";

import { api } from "../../../../convex/_generated/api";
import {
  DETAIL_KEYS,
  DETAIL_LABELS,
  MAX_REPORT_MESSAGE_LENGTH,
  technicalDetails,
  withoutDetail,
} from "../report";

/** Longest side sent: a 4096 × 4096 canvas is the largest every browser can draw. */
const MAX_PICTURE_SIDE = 4096;

/** A redrawn copy, so the location, device and time saved in the file stay behind. */
const redrawn = async (file: File) => {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, MAX_PICTURE_SIDE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  // A browser that cannot write the type, as with GIF, writes a PNG.
  return new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((copy) => (copy ? resolve(copy) : reject(new Error("Empty picture"))), file.type, 0.9),
  );
};

interface ReportProblemDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Focuses what led here: with no DialogTrigger, the dialog cannot. */
  returnFocus: () => void;
  /** What the report starts with, e.g. the comment it is about. The cursor starts at the end of its first line. */
  initialMessage?: string;
}

export const ReportProblemDialog = ({ open, onOpenChange, returnFocus, initialMessage }: ReportProblemDialogProps) => {
  const [isSending, setIsSending] = useState(false);

  return (
    // Stays open while sending, so a failure is seen.
    <Dialog open={open} onOpenChange={(next) => (next || !isSending) && onOpenChange(next)}>
      <DialogContent
        className="max-h-[90dvh] overflow-y-auto"
        showCloseButton={!isSending}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          returnFocus();
        }}
      >
        <DialogHeader>
          <DialogTitle>Report a problem</DialogTitle>
          <DialogDescription>
            Goes to the Codenaya team with your account. Only what you see here is sent with it.
          </DialogDescription>
        </DialogHeader>
        {/* Remounts on open so each report starts empty, with fresh details. */}
        {open && (
          <ReportForm
            initialMessage={initialMessage}
            isSending={isSending}
            onSendingChange={setIsSending}
            onDone={() => onOpenChange(false)}
          />
        )}
      </DialogContent>
    </Dialog>
  );
};

interface ReportFormProps {
  initialMessage?: string;
  isSending: boolean;
  onSendingChange: (isSending: boolean) => void;
  onDone: () => void;
}

const ReportForm = ({ initialMessage = "", isSending, onSendingChange, onDone }: ReportFormProps) => {
  const generateUploadUrl = useMutation(api.feedback.generateUploadUrl);
  const [message, setMessage] = useState(initialMessage);
  const [picture, setPicture] = useState<{ file: File; url: string } | null>(null);
  const [details, setDetails] = useState(() =>
    technicalDetails({
      pathname: window.location.pathname,
      userAgent: navigator.userAgent,
      width: window.innerWidth,
      height: window.innerHeight,
      version: process.env.NEXT_PUBLIC_VERCEL_GIT_COMMIT_SHA,
    }),
  );
  const [error, setError] = useState<string | null>(null);
  // Kept so a retry after a rate limit does not upload the picture twice.
  const uploaded = useRef<{ file: File; storageId: string } | null>(null);
  // One id per form, so a retry after a lost reply does not save a second report.
  const requestId = useRef(crypto.randomUUID()).current;
  const fileInput = useRef<HTMLInputElement>(null);
  const messageBox = useRef<HTMLTextAreaElement>(null);

  // The dialog focuses the box after this, and keeps the cursor.
  useEffect(() => {
    const end = initialMessage.split("\n")[0].length;
    messageBox.current?.setSelectionRange(end, end);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, on opening
  }, []);

  useEffect(() => {
    const url = picture?.url;
    return () => {
      if (url) URL.revokeObjectURL(url);
    };
  }, [picture]);

  const removePicture = () => {
    setPicture(null);
    if (fileInput.current) fileInput.current.value = "";
  };

  const choosePicture = (file: File | undefined) => {
    setError(null);
    if (!file) return setPicture(null);
    if (!isChatImageType(file.type) || file.size > MAX_CHAT_IMAGE_BYTES) {
      removePicture();
      return setError(`Pictures must be PNG, JPEG, WebP or GIF, up to ${MAX_CHAT_IMAGE_BYTES / 1024 / 1024} MB`);
    }
    setPicture({ file, url: URL.createObjectURL(file) });
  };

  const shownDetails = DETAIL_KEYS.filter((key) => details[key] !== undefined);

  /** The storage id, or null when the picture cannot be prepared. */
  const uploadPicture = async (file: File) => {
    if (uploaded.current?.file !== file) {
      const copy = await redrawn(file).catch(() => null);
      if (!copy || copy.size > MAX_CHAT_IMAGE_BYTES) return null;
      const result = await fetch(await generateUploadUrl(), {
        method: "POST",
        headers: { "Content-Type": copy.type },
        body: copy,
      });
      if (!result.ok) throw new Error("Upload failed");
      const { storageId } = (await result.json()) as { storageId: string };
      uploaded.current = { file, storageId };
    }
    return uploaded.current.storageId;
  };

  const send = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!message.trim()) return setError("Describe what went wrong");
    setError(null);
    onSendingChange(true);
    try {
      const pictureId = picture ? await uploadPicture(picture.file) : undefined;
      if (pictureId === null) return setError("Could not prepare this picture. Remove it or try a smaller one.");
      const response = await fetch("/api/feedback", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message, details, pictureId, requestId }),
      });
      if (!response.ok) {
        if (response.status !== 429) uploaded.current = null;
        const data = (await response.json().catch(() => null)) as { error?: string } | null;
        return setError(data?.error ?? "Could not send the report");
      }
      toast.success("Report sent");
      onDone();
    } catch {
      setError("Could not send the report. Check your connection.");
    } finally {
      onSendingChange(false);
    }
  };

  return (
    <form onSubmit={send} className="min-w-0">
      {/* Nothing can be removed or edited once it is on its way. */}
      <fieldset disabled={isSending} className="flex min-w-0 flex-col gap-4">
        <Field>
          <FieldLabel htmlFor="report-message">What went wrong?</FieldLabel>
          <Textarea
            ref={messageBox}
            id="report-message"
            value={message}
            onChange={(event) => setMessage(event.target.value)}
            maxLength={MAX_REPORT_MESSAGE_LENGTH}
            className="max-h-48 min-h-28"
            required
          />
        </Field>

        <Field>
          <FieldLabel htmlFor="report-picture">Picture (optional)</FieldLabel>
          <Input
            ref={fileInput}
            id="report-picture"
            type="file"
            accept={CHAT_IMAGE_TYPES.join(",")}
            onChange={(event) => choosePicture(event.target.files?.[0])}
          />
          {picture && (
            <div className="flex items-start gap-2">
              {/* eslint-disable-next-line @next/next/no-img-element -- a local blob: URL */}
              <img src={picture.url} alt="Picture to send" className="max-h-40 min-w-0 rounded-md border" />
              <Button type="button" variant="ghost" size="icon-sm" aria-label="Remove picture" onClick={removePicture}>
                <XIcon />
              </Button>
            </div>
          )}
          {picture?.file.type === "image/gif" && (
            <p className="text-xs text-muted-foreground">A GIF is sent as a still picture.</p>
          )}
        </Field>

        {shownDetails.length > 0 && (
          <section aria-labelledby="report-details" className="space-y-1">
            <h3 id="report-details" className="text-sm font-medium">
              Technical details
            </h3>
            <ul className="divide-y rounded-md border text-xs">
              {shownDetails.map((key) => (
                <li key={key} className="flex items-center gap-2 py-1 pr-1 pl-3">
                  <span className="w-24 shrink-0 text-muted-foreground">{DETAIL_LABELS[key]}</span>
                  <span className="min-w-0 flex-1 break-all">{details[key]}</span>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`Remove ${DETAIL_LABELS[key]}`}
                    // Undefined keys are dropped from the request body.
                    onClick={() => setDetails((current) => withoutDetail(current, key))}
                  >
                    <XIcon />
                  </Button>
                </li>
              ))}
            </ul>
          </section>
        )}

        {error && <FieldError>{error}</FieldError>}

        <DialogFooter>
          <Button type="submit">
            {isSending && <Spinner />}
            Send report
          </Button>
        </DialogFooter>
      </fieldset>
    </form>
  );
};
