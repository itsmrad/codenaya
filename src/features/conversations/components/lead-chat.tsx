import { type FormEvent, useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { CornerLeftUpIcon } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { convexErrorMessage } from "@/lib/convex-error";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { DEFAULT_CONVERSATION_TITLE } from "../constants";
import { useConversation } from "../hooks/use-conversations";
import { DEFAULT_LEAD_CHATS, DEFAULT_LEAD_CREDITS, LEAD_CHAT_STATES, MAX_LEAD_CHATS, areLeadLimits } from "../lead-chat";

interface LeadChatDialogProps {
  projectId: Id<"projects">;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated: (conversationId: Id<"conversations">) => void;
}

/** Starts a lead chat, with the most chats it may start and the most credits these may use. */
export const LeadChatDialog = ({ open, onOpenChange, ...form }: LeadChatDialogProps) => (
  <Dialog open={open} onOpenChange={onOpenChange}>
    <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-md">
      <DialogHeader>
        <DialogTitle>New lead chat</DialogTitle>
        <DialogDescription>
          Its agent plans the work with you and starts other chats, which do it one after another. It changes no files itself.
        </DialogDescription>
      </DialogHeader>
      <NewLeadChatForm {...form} onClose={() => onOpenChange(false)} />
    </DialogContent>
  </Dialog>
);

const NewLeadChatForm = ({ projectId, onCreated, onClose }: Pick<LeadChatDialogProps, "projectId" | "onCreated"> & { onClose: () => void }) => {
  const create = useMutation(api.leadChats.create);
  return (
    <LeadLimitsForm
      limits={{ maxChats: DEFAULT_LEAD_CHATS, maxCredits: DEFAULT_LEAD_CREDITS }}
      submit="Create"
      failure="Couldn't create the lead chat. Try again in a moment."
      onSubmit={async (limits) => onCreated(await create({ projectId, title: DEFAULT_CONVERSATION_TITLE, ...limits }))}
      onClose={onClose}
    />
  );
};

interface LeadLimits {
  maxChats: number;
  maxCredits: number;
}

const LeadLimitsForm = ({ limits, started = 0, submit, failure, onSubmit, onClose }: {
  limits: LeadLimits;
  /** Chats it started already: it can't be allowed fewer. */
  started?: number;
  submit: string;
  failure: string;
  onSubmit: (limits: LeadLimits) => Promise<unknown>;
  onClose: () => void;
}) => {
  const [chats, setChats] = useState(String(limits.maxChats));
  const [credits, setCredits] = useState(String(limits.maxCredits));
  const [submitted, setSubmitted] = useState(false);
  const [saving, setSaving] = useState(false);
  const minChats = Math.max(1, started);
  // Number("") is 0, which no limit may be.
  const maxChats = Number(chats);
  const maxCredits = Number(credits);
  const chatsFit = areLeadLimits({ maxChats, maxCredits: 1 }) && maxChats >= minChats;
  const wrongChats = submitted && !chatsFit;
  const wrongCredits = submitted && !areLeadLimits({ maxChats: 1, maxCredits });

  const save = async (event: FormEvent) => {
    event.preventDefault();
    setSubmitted(true);
    if (!chatsFit || !areLeadLimits({ maxChats, maxCredits }) || saving) return;
    setSaving(true);
    try {
      await onSubmit({ maxChats, maxCredits });
      onClose();
    } catch (error) {
      toast.error(convexErrorMessage(error, failure));
    } finally {
      setSaving(false);
    }
  };

  return (
    // The browser's own number messages would hide ours.
    <form noValidate onSubmit={(event) => void save(event)} className="flex min-w-0 flex-col gap-5">
      <Field data-invalid={wrongChats}>
        <FieldLabel htmlFor="lead-chats">Most chats it may start</FieldLabel>
        <Input
          id="lead-chats"
          type="number"
          inputMode="numeric"
          min={minChats}
          max={MAX_LEAD_CHATS}
          step={1}
          value={chats}
          onChange={(event) => setChats(event.target.value)}
          aria-invalid={wrongChats}
          aria-describedby="lead-chats-help"
        />
        {wrongChats ? (
          <FieldError id="lead-chats-help">{`Enter a whole number from ${minChats} to ${MAX_LEAD_CHATS}.${started > 0 ? ` It started ${started} already.` : ""}`}</FieldError>
        ) : (
          <FieldDescription id="lead-chats-help">Each chat uses credits like a request of your own.</FieldDescription>
        )}
      </Field>
      <Field data-invalid={wrongCredits}>
        <FieldLabel htmlFor="lead-credits">Most credits, all these chats together</FieldLabel>
        <Input
          id="lead-credits"
          type="number"
          inputMode="numeric"
          min={1}
          step={1}
          value={credits}
          onChange={(event) => setCredits(event.target.value)}
          aria-invalid={wrongCredits}
          aria-describedby="lead-credits-help"
        />
        {wrongCredits ? (
          <FieldError id="lead-credits-help">Enter a whole number of at least 1.</FieldError>
        ) : (
          <FieldDescription id="lead-credits-help">
            The step that reaches the limit still finishes, so it can go slightly over. Runs on your own key don&apos;t use credits.
          </FieldDescription>
        )}
      </Field>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose}>
          Cancel
        </Button>
        {/* Not `disabled`, which would drop keyboard focus. */}
        <Button type="submit" aria-disabled={saving || undefined} className={cn(saving && "opacity-50")}>
          {saving && <Spinner />}
          {submit}
        </Button>
      </DialogFooter>
    </form>
  );
};

/** Changes what a lead may still do. A run that is going keeps the limit it began with. */
const ChangeLimits = ({ conversationId, lead }: { conversationId: Id<"conversations">; lead: LeadLimits & { started: number } }) => {
  const setLimits = useMutation(api.leadChats.setLimits);
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size="sm" variant="ghost" className="h-7 shrink-0 px-2 text-[13px] font-normal text-muted-foreground hover:text-foreground max-md:h-11">
          Change limits
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Limits of this lead chat</DialogTitle>
          <DialogDescription>
            They hold for what starts from now on. Chats that were paused stay paused until you send their message.
          </DialogDescription>
        </DialogHeader>
        <LeadLimitsForm
          limits={lead}
          started={lead.started}
          submit="Save"
          failure="Couldn't change the limits. Try again in a moment."
          onSubmit={(limits) => setLimits({ conversationId, ...limits })}
          onClose={() => setOpen(false)}
        />
      </DialogContent>
    </Dialog>
  );
};

/** The way back from a chat to the lead that started it. Nothing once the lead was deleted. */
export const LeadLink = ({ leadId, onSelect }: {
  leadId: Id<"conversations">;
  onSelect: (conversationId: Id<"conversations">) => void;
}) => {
  const lead = useConversation(leadId);
  if (!lead) return null;
  return (
    <div className="shrink-0 border-b px-4 py-1.5">
      <button
        type="button"
        onClick={() => onSelect(leadId)}
        className="flex min-h-8 w-full items-center gap-2 rounded-sm text-left text-[13px] text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring max-md:min-h-11"
      >
        <CornerLeftUpIcon aria-hidden="true" className="size-4 shrink-0" />
        <span className="min-w-0 truncate">Started by the lead chat “{lead.title}”</span>
      </button>
    </div>
  );
};

/** The chats a lead chat started and how each is doing, above its messages. */
export const LeadChatList = ({ conversationId, onSelect }: {
  conversationId: Id<"conversations">;
  onSelect: (conversationId: Id<"conversations">) => void;
}) => {
  const overview = useQuery(api.leadChats.overview, { conversationId });
  if (!overview) return null;
  const { chats, started, maxChats, creditsUsed, maxCredits } = overview;
  return (
    <section aria-label="Chats of this lead" className="shrink-0 border-b px-4 py-3 text-sm">
      <div className="flex items-center justify-between gap-3">
        <p className="min-w-0 text-[13px] text-muted-foreground">
          {`Lead chat: ${started} of ${maxChats} ${maxChats === 1 ? "chat" : "chats"} started, ${creditsUsed.toLocaleString("en-US")} of ${maxCredits.toLocaleString("en-US")} ${maxCredits === 1 ? "credit" : "credits"} used`}
        </p>
        <ChangeLimits conversationId={conversationId} lead={overview} />
      </div>
      {chats.length > 0 && (
        <ul className="mt-1 max-h-48 overflow-y-auto">
          {chats.map(({ conversationId: id, title, state }) => (
            <li key={id}>
              <button
                type="button"
                onClick={() => onSelect(id)}
                className="flex min-h-8 w-full items-center gap-3 rounded-sm text-left outline-none hover:underline focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring max-md:min-h-11"
              >
                <span className="min-w-0 flex-1 truncate">{title}</span>
                <span className={cn("shrink-0 text-[13px] text-muted-foreground", state === "failed" && "text-destructive")}>
                  {LEAD_CHAT_STATES[state]}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
};
