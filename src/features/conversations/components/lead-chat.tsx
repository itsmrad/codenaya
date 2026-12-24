import { type FormEvent, useState } from "react";
import { useMutation, useQuery } from "convex/react";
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
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { convexErrorMessage } from "@/lib/convex-error";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { DEFAULT_CONVERSATION_TITLE } from "../constants";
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
      <LeadChatForm {...form} onClose={() => onOpenChange(false)} />
    </DialogContent>
  </Dialog>
);

const LeadChatForm = ({ projectId, onCreated, onClose }: Pick<LeadChatDialogProps, "projectId" | "onCreated"> & { onClose: () => void }) => {
  const create = useMutation(api.leadChats.create);
  const [chats, setChats] = useState(String(DEFAULT_LEAD_CHATS));
  const [credits, setCredits] = useState(String(DEFAULT_LEAD_CREDITS));
  const [submitted, setSubmitted] = useState(false);
  const [creating, setCreating] = useState(false);
  // Number("") is 0, which no limit may be.
  const maxChats = Number(chats);
  const maxCredits = Number(credits);
  const wrongChats = submitted && !areLeadLimits({ maxChats, maxCredits: 1 });
  const wrongCredits = submitted && !areLeadLimits({ maxChats: 1, maxCredits });

  const start = async (event: FormEvent) => {
    event.preventDefault();
    setSubmitted(true);
    if (!areLeadLimits({ maxChats, maxCredits }) || creating) return;
    setCreating(true);
    try {
      onCreated(await create({ projectId, title: DEFAULT_CONVERSATION_TITLE, maxChats, maxCredits }));
      onClose();
    } catch (error) {
      toast.error(convexErrorMessage(error, "Couldn't create the lead chat. Try again in a moment."));
    } finally {
      setCreating(false);
    }
  };

  return (
    // The browser's own number messages would hide ours.
    <form noValidate onSubmit={(event) => void start(event)} className="flex min-w-0 flex-col gap-5">
      <Field data-invalid={wrongChats}>
        <FieldLabel htmlFor="lead-chats">Most chats it may start</FieldLabel>
        <Input
          id="lead-chats"
          type="number"
          inputMode="numeric"
          min={1}
          max={MAX_LEAD_CHATS}
          step={1}
          value={chats}
          onChange={(event) => setChats(event.target.value)}
          aria-invalid={wrongChats}
          aria-describedby="lead-chats-help"
        />
        {wrongChats ? (
          <FieldError id="lead-chats-help">{`Enter a whole number from 1 to ${MAX_LEAD_CHATS}.`}</FieldError>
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
        <Button type="submit" aria-disabled={creating || undefined} className={cn(creating && "opacity-50")}>
          {creating && <Spinner />}
          Create
        </Button>
      </DialogFooter>
    </form>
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
      <p className="text-[13px] text-muted-foreground">
        {`Lead chat: ${started} of ${maxChats} ${maxChats === 1 ? "chat" : "chats"} started, ${creditsUsed.toLocaleString("en-US")} of ${maxCredits.toLocaleString("en-US")} ${maxCredits === 1 ? "credit" : "credits"} used`}
      </p>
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
