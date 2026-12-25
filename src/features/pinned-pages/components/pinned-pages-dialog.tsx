"use client";

import { type FormEvent, useState } from "react";
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { formatDistanceToNow } from "date-fns";
import ky, { HTTPError } from "ky";
import { PinOffIcon, RefreshCwIcon } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { githubReplyMessage } from "@/features/projects/utils/github-reply";
import { convexErrorMessage } from "@/lib/convex-error";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { MAX_PINNED_PAGES, cleanPinPath } from "../pinned-pages";

type Pin = FunctionReturnType<typeof api.pinnedPages.list>[number];

/** Pins the page or takes its picture again. Returns what to tell the user when that did not work. */
const askForPicture = async (projectId: Id<"projects">, path: string) => {
  try {
    await ky.post("/api/pinned-pages", { json: { projectId, path }, retry: 0 });
  } catch (error) {
    if (!(error instanceof HTTPError)) return "Couldn't pin the page. See if you are online, then try again.";
    return githubReplyMessage({
      status: error.response.status,
      // A proxy or a crash can answer with HTML.
      body: await error.response.json().catch(() => null),
      retryAfter: error.response.headers.get("Retry-After"),
      fallback: "Couldn't pin the page.",
    });
  }
};

/** The pages of the app that should stay as they are (#349), each with its picture. */
export const PinnedPagesDialog = ({ projectId, onClose }: { projectId: Id<"projects">; onClose: () => void }) => {
  const pins = useQuery(api.pinnedPages.list, { projectId });
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Pinned pages</DialogTitle>
          <DialogDescription>
            Pin a page that is right, and Codenaya keeps a picture of how it looks. A few minutes after a
            run that changed your app, the chat says which pinned pages look different. A single changed word is too small
            to notice. You can pin {MAX_PINNED_PAGES} pages.
          </DialogDescription>
        </DialogHeader>
        {pins && (pins.length < MAX_PINNED_PAGES
          ? <PinForm projectId={projectId} />
          : <p className="text-sm text-muted-foreground">All {MAX_PINNED_PAGES} are in use. Unpin a page to pin another.</p>)}
        {!pins && <Spinner className="mx-auto" />}
        {pins && pins.length > 0 && (
          <ul aria-label="Pinned pages" className="flex min-w-0 flex-col gap-3">
            {pins.map((pin) => <PinRow key={pin._id} projectId={projectId} pin={pin} />)}
          </ul>
        )}
      </DialogContent>
    </Dialog>
  );
};

const PinForm = ({ projectId }: { projectId: Id<"projects"> }) => {
  const [path, setPath] = useState("/");
  const [error, setError] = useState<string>();
  const [sending, setSending] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!cleanPinPath(path)) return setError("Enter a page of your app that starts with a slash, like /pricing.");
    setSending(true);
    const failure = await askForPicture(projectId, path);
    setSending(false);
    setError(failure);
    if (!failure) setPath("/");
  };

  return (
    <form onSubmit={submit}>
      <Field data-invalid={error !== undefined}>
        <FieldLabel htmlFor="pin-path">Page</FieldLabel>
        <div className="flex gap-2">
          <Input
            id="pin-path"
            className="font-mono"
            value={path}
            onChange={(event) => setPath(event.target.value)}
            aria-describedby="pin-path-hint"
            aria-invalid={error !== undefined}
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
          />
          <Button type="submit" disabled={sending}>{sending ? "Pinning..." : "Pin this page"}</Button>
        </div>
        <FieldDescription id="pin-path-hint">
          / is the first page. The picture is taken from your current files, without environment variables and without
          anyone signed in. It takes a few minutes.
        </FieldDescription>
        {error && <FieldError>{error}</FieldError>}
      </Field>
    </form>
  );
};

const pinStatus = ({ state, note, takenAt }: Pin) =>
  state === "taking" ? "Taking its picture..."
    : state === "failed" ? note
      : takenAt && `Picture taken ${formatDistanceToNow(takenAt, { addSuffix: true })}`;

const PinRow = ({ projectId, pin }: { projectId: Id<"projects">; pin: Pin }) => {
  const removePin = useMutation(api.pinnedPages.remove);
  const { path, state, pictureUrl } = pin;

  const takeAgain = async () => {
    const failure = await askForPicture(projectId, path);
    if (failure) toast.error(failure);
  };
  const unpin = () =>
    removePin({ pinId: pin._id }).catch((error) => { toast.error(convexErrorMessage(error, "Couldn't unpin the page")); });

  return (
    <li className="flex min-w-0 flex-col gap-3 rounded-md border p-3">
      <div className="flex min-w-0 items-center gap-2">
        <div className="min-w-0 flex-1">
          <p className="truncate font-mono text-sm" title={path}>{path}</p>
          <p role="status" className="text-xs text-muted-foreground">{pinStatus(pin)}</p>
        </div>
        <Button
          size="icon" variant="ghost" disabled={state === "taking"} onClick={takeAgain}
          title="Take a new picture" aria-label={`Take a new picture of ${path}`}
        >
          <RefreshCwIcon className="size-4" />
        </Button>
        <Button size="icon" variant="ghost" onClick={unpin} title="Unpin" aria-label={`Unpin ${path}`}>
          <PinOffIcon className="size-4" />
        </Button>
      </div>
      {pictureUrl && (
        <a href={pictureUrl} target="_blank" rel="noopener noreferrer" className="rounded-md border" aria-label={`Open the picture of ${path}`}>
          {/* eslint-disable-next-line @next/next/no-img-element -- a signed storage address */}
          <img src={pictureUrl} alt={`How ${path} looks`} loading="lazy" className="max-h-48 w-full rounded-md object-cover object-top" />
        </a>
      )}
    </li>
  );
};
