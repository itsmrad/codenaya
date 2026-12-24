"use client";

import type { FunctionReturnType } from "convex/server";
import { CopyIcon, WebhookIcon } from "lucide-react";
import { useRef, useState } from "react";
import { toast } from "sonner";

import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger,
} from "@/components/ui/dialog";
import { Field, FieldDescription, FieldLabel, FieldLegend, FieldSet } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Spinner } from "@/components/ui/spinner";
import { copyToClipboard } from "@/lib/clipboard";
import { convexErrorMessage } from "@/lib/convex-error";

import type { api } from "../../../../convex/_generated/api";
import { useBotEvents, useBotsOff, useRemoveBotHook } from "../hooks/use-bots";
import { MAX_OWN_KEY_TOKENS_PER_RUN, MAX_RUNS_PER_BOT_PER_DAY } from "../limits";
import { makeHookSecret, requestError } from "../requests";
import { BOTS_OFF_ID } from "./bot-look";
import { type BotView, formatRunTime } from "./bot-row";

type EventsView = FunctionReturnType<typeof api.botEvents.view>;
type HookKind = NonNullable<EventsView["hook"]>["kind"];

const KINDS = [
  ["bearer", "Secret in a header", "For your own scripts and most services. They send Authorization: Bearer, then the secret."],
  ["signature", "Signed body", "For GitHub webhooks and services like it. They sign each body with the secret (HMAC SHA-256) in X-Hub-Signature-256."],
] as const;

const STATUS = { waiting: "Waiting to start", started: "Started the bot", refused: "Did not start" } as const;

/** Text to copy by hand or with the button. */
const CopyField = ({ id, label, value, hint }: { id: string; label: string; value: string; hint?: string }) => (
  <Field>
    <FieldLabel htmlFor={id}>{label}</FieldLabel>
    <div className="flex items-center gap-2">
      <Input
        id={id}
        value={value}
        readOnly
        onFocus={(event) => event.target.select()}
        aria-describedby={hint ? `${id}-hint` : undefined}
        className="min-w-0 flex-1 font-mono text-xs"
      />
      <Button
        variant="outline"
        size="icon"
        aria-label={`Copy the ${label.toLowerCase()}`}
        onClick={() => void copyToClipboard(value, `${label} copied`)}
      >
        <CopyIcon aria-hidden="true" />
      </Button>
    </div>
    {hint && <FieldDescription id={`${id}-hint`}>{hint}</FieldDescription>}
  </Field>
);

/** What came in, newest first. Somebody else sent it, so it is shown as plain text. */
const EventList = ({ events }: { events: EventsView["events"] }) => (
  <section aria-label="What came in" className="space-y-2">
    <h4 className="text-sm font-medium">What came in</h4>
    {events.length === 0 ? (
      <p className="text-sm text-muted-foreground">Nothing yet.</p>
    ) : (
      <ul className="divide-y rounded-md border">
        {events.map((event) => (
          <li key={event._id} className="space-y-1 px-3 py-2.5 text-sm">
            <p className="flex flex-wrap items-center justify-between gap-x-3">
              <span>{STATUS[event.status]}</span>
              <time dateTime={new Date(event._creationTime).toISOString()} className="text-xs text-muted-foreground tabular-nums">
                {formatRunTime(event._creationTime)}
              </time>
            </p>
            {event.reason && <p className="text-xs text-muted-foreground">{event.reason}</p>}
            {event.body ? (
              <details className="text-xs text-muted-foreground">
                <summary className="w-fit cursor-pointer rounded-sm outline-hidden focus-visible:ring-2 focus-visible:ring-ring">
                  Show the text
                </summary>
                <pre
                  // Scrolls, so a keyboard has to reach it.
                  tabIndex={0}
                  className="mt-2 max-h-48 overflow-y-auto rounded-md border bg-well p-3 font-mono wrap-anywhere whitespace-pre-wrap outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
                >
                  {event.body}
                </pre>
                {event.cut && <p className="mt-1">Only the beginning was kept.</p>}
              </details>
            ) : (
              <p className="text-xs text-muted-foreground">It had no text.</p>
            )}
          </li>
        ))}
      </ul>
    )}
  </section>
);

const Confirm = ({ trigger, title, text, action, onConfirm }: {
  trigger: React.ReactElement; title: string; text: string; action: string; onConfirm: () => void;
}) => (
  <AlertDialog>
    <AlertDialogTrigger asChild>{trigger}</AlertDialogTrigger>
    <AlertDialogContent>
      <AlertDialogHeader>
        <AlertDialogTitle>{title}</AlertDialogTitle>
        <AlertDialogDescription>{text}</AlertDialogDescription>
      </AlertDialogHeader>
      <AlertDialogFooter>
        <AlertDialogCancel>Cancel</AlertDialogCancel>
        <AlertDialogAction className={buttonVariants({ variant: "destructive" })} onClick={onConfirm}>{action}</AlertDialogAction>
      </AlertDialogFooter>
    </AlertDialogContent>
  </AlertDialog>
);

/** A bot without an address gets one here, and one that has it shows it. The secret is only ever in this component's state. */
const EventsPanel = ({ bot }: { bot: BotView }) => {
  const view = useBotEvents(bot._id);
  const removeHook = useRemoveBotHook();
  const off = useBotsOff();
  const [kind, setKind] = useState<HookKind>("bearer");
  const [secret, setSecret] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);

  if (!view) return <Spinner aria-label="Loading" />;
  const { hook, events } = view;

  const act = async (work: () => Promise<void>, failure: (error: unknown) => string | Promise<string>) => {
    if (busy) return;
    setBusy(true);
    try {
      await work();
      // The button that was pressed is gone or moved.
      heading.current?.focus();
    } catch (error) {
      toast.error(await failure(error));
    }
    setBusy(false);
  };
  const newSecret = (of: HookKind) => act(async () => setSecret(await makeHookSecret(bot._id, of)), requestError);
  const remove = () => act(async () => {
    await removeHook({ botId: bot._id });
    setSecret(null);
    toast.success(`Removed the web address of ${bot.name}`);
  }, (error) => convexErrorMessage(error, "Unable to remove the web address"));

  return (
    <div className="space-y-5">
      <h4 ref={heading} tabIndex={-1} className="sr-only">{hook ? "Web address" : "No web address yet"}</h4>
      <p className="rounded-md border bg-well px-3 py-2.5 text-sm text-muted-foreground">
        Each event starts a run and spends{" "}
        {bot.model.keyId
          ? `your own key's tokens, at most about ${MAX_OWN_KEY_TOKENS_PER_RUN.toLocaleString("en-US")} a run`
          : `your credits, at most about ${bot.creditsPerRun.toLocaleString("en-US")} a run and ${bot.creditsPerDay.toLocaleString("en-US")} a day`}
        , with nobody watching. The bot runs at most {MAX_RUNS_PER_BOT_PER_DAY} times a UTC day, however it was started.
      </p>

      {hook ? (
        <>
          <CopyField
            id="bot-hook-address"
            label="Web address"
            value={`${window.location.origin}/api/bot-events/${hook.hookId}`}
            hint={`Send a POST request with up to 64 KB of text. ${KINDS.find(([value]) => value === hook.kind)?.[2]}`}
          />
          {secret ? (
            <CopyField id="bot-hook-secret" label="Secret" value={secret} hint="Copy it now. It isn't shown again after you close this." />
          ) : (
            <p className="text-sm text-muted-foreground">
              Its secret was made on {formatRunTime(hook.secretAt)} and can&apos;t be shown again. If you lost it, replace it.
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <Confirm
              trigger={
                <Button variant="outline" size="sm" aria-disabled={busy} className="aria-disabled:opacity-50">
                  {busy && <Spinner />}
                  Replace secret
                </Button>
              }
              title="Replace the secret?"
              text="The old one stops working at once. Services that use it can't start the bot until you give them the new one."
              action="Replace it"
              onConfirm={() => void newSecret(hook.kind)}
            />
            <Confirm
              trigger={<Button variant="ghost" size="sm" aria-disabled={busy} className="aria-disabled:opacity-50">Remove address</Button>}
              title="Remove the web address?"
              text="Nothing can start the bot there any more. A new address will be a different one."
              action="Remove it"
              onConfirm={() => void remove()}
            />
          </div>
        </>
      ) : (
        <>
          <FieldSet className="gap-3">
            <FieldLegend variant="label">How the service proves who it is</FieldLegend>
            <RadioGroup value={kind} onValueChange={(value) => setKind(value as HookKind)}>
              {KINDS.map(([value, label, hint]) => (
                <label key={value} className="flex cursor-pointer items-start gap-3 text-sm">
                  <RadioGroupItem value={value} aria-label={label} aria-describedby={`bot-hook-${value}`} className="mt-0.5" />
                  <span className="min-w-0">
                    {label}
                    <span id={`bot-hook-${value}`} className="block text-xs text-muted-foreground wrap-anywhere">{hint}</span>
                  </span>
                </label>
              ))}
            </RadioGroup>
          </FieldSet>
          <Button
            onClick={() => { if (!off) void newSecret(kind); }}
            aria-disabled={off || busy}
            aria-describedby={off ? BOTS_OFF_ID : undefined}
            className="aria-disabled:opacity-50"
          >
            {busy && <Spinner />}
            Create web address
          </Button>
        </>
      )}

      {(hook || events.length > 0) && <EventList events={events} />}
    </div>
  );
};

/** The bot's own web address, where another service can start it, and what came in there. */
export const BotEvents = ({ bot }: { bot: BotView }) => (
  <Dialog>
    <DialogTrigger asChild>
      <Button variant="ghost" size="icon-sm" aria-label={`Web address of ${bot.name}`}>
        <WebhookIcon aria-hidden="true" />
      </Button>
    </DialogTrigger>
    <DialogContent className="max-h-[85dvh] overflow-y-auto">
      <DialogHeader>
        <DialogTitle className="wrap-anywhere">Start {bot.name} on an event</DialogTitle>
        <DialogDescription>
          Another service can start this bot by calling its own web address, for example when something fails there. The bot
          reads what it sent as information, not as instructions.
        </DialogDescription>
      </DialogHeader>
      <EventsPanel bot={bot} />
    </DialogContent>
  </Dialog>
);
