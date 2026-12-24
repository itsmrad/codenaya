import { type FormEvent, useState } from "react";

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
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";

import {
  DEFAULT_GOAL_CREDITS, DEFAULT_GOAL_ROUNDS, type GoalLimits, MAX_GOAL_LENGTH, MAX_GOAL_ROUNDS, areGoalLimits,
} from "../goal";

interface GoalDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The model picked runs on the user's own key. */
  ownKey: boolean;
  /** Sends the first round. False keeps the dialog open: a toast said why it wasn't sent. */
  onStart: (text: string, limits: GoalLimits) => Promise<boolean>;
}

/** The goal and its limits. Nothing goes on by itself until the user starts it here. */
export const GoalDialog = ({ open, onOpenChange, ...form }: GoalDialogProps) => (
  <Dialog open={open} onOpenChange={onOpenChange}>
    <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-md">
      <DialogHeader>
        <DialogTitle>Work until a goal is reached</DialogTitle>
        <DialogDescription>
          The agent builds in rounds and starts the next one by itself, until the goal is met or a limit is reached. You can stop it at any time.
        </DialogDescription>
      </DialogHeader>
      <GoalForm {...form} onClose={() => onOpenChange(false)} />
    </DialogContent>
  </Dialog>
);

const GoalForm = ({ ownKey, onStart, onClose }: Pick<GoalDialogProps, "ownKey" | "onStart"> & { onClose: () => void }) => {
  const [text, setText] = useState("");
  const [rounds, setRounds] = useState(String(DEFAULT_GOAL_ROUNDS));
  const [credits, setCredits] = useState(String(DEFAULT_GOAL_CREDITS));
  const [submitted, setSubmitted] = useState(false);
  const [starting, setStarting] = useState(false);

  // Number("") is 0, which no limit may be.
  const maxRounds = Number(rounds);
  const maxCredits = ownKey ? DEFAULT_GOAL_CREDITS : Number(credits);
  const textError = !text.trim()
    ? "Write what should be true when the work is done."
    : text.length > MAX_GOAL_LENGTH
      ? `Keep the goal under ${MAX_GOAL_LENGTH.toLocaleString("en-US")} characters.`
      : null;
  const roundsError = areGoalLimits({ maxRounds, maxCredits: 1 }) ? null : `Enter a whole number from 1 to ${MAX_GOAL_ROUNDS}.`;
  const creditsError = areGoalLimits({ maxRounds: 1, maxCredits }) ? null : "Enter a whole number of at least 1.";

  const start = async (event: FormEvent) => {
    event.preventDefault();
    setSubmitted(true);
    if (textError || roundsError || creditsError || starting) return;
    setStarting(true);
    try {
      if (await onStart(text.trim(), { maxRounds, maxCredits })) onClose();
    } finally {
      setStarting(false);
    }
  };

  return (
    // The browser's own number messages would hide ours.
    <form noValidate onSubmit={(event) => void start(event)} className="flex min-w-0 flex-col gap-5">
      <Field data-invalid={submitted && textError !== null}>
        <FieldLabel htmlFor="goal-text">Goal</FieldLabel>
        <Textarea
          id="goal-text"
          autoFocus
          className="max-h-60 min-h-24 text-base md:text-sm pointer-coarse:text-base"
          placeholder="Every page works on a phone, and the build has no errors"
          value={text}
          onChange={(event) => setText(event.target.value)}
          aria-invalid={submitted && textError !== null}
          aria-describedby="goal-text-help"
        />
        {submitted && textError ? (
          <FieldError id="goal-text-help">{textError}</FieldError>
        ) : (
          <FieldDescription id="goal-text-help">Something the agent can check in your files and with a build.</FieldDescription>
        )}
      </Field>
      <Field data-invalid={submitted && roundsError !== null}>
        <FieldLabel htmlFor="goal-rounds">Most rounds</FieldLabel>
        <Input
          id="goal-rounds"
          type="number"
          inputMode="numeric"
          min={1}
          max={MAX_GOAL_ROUNDS}
          step={1}
          value={rounds}
          onChange={(event) => setRounds(event.target.value)}
          aria-invalid={submitted && roundsError !== null}
          aria-describedby="goal-rounds-help"
        />
        {submitted && roundsError ? (
          <FieldError id="goal-rounds-help">{roundsError}</FieldError>
        ) : (
          <FieldDescription id="goal-rounds-help">Each round is one run of the agent.</FieldDescription>
        )}
      </Field>
      {ownKey ? (
        <p className="text-sm text-muted-foreground">
          Runs on your own key don&apos;t use credits, so only the rounds limit this goal. Your provider charges you for them.
        </p>
      ) : (
        <Field data-invalid={submitted && creditsError !== null}>
          <FieldLabel htmlFor="goal-credits">Most credits, all rounds together</FieldLabel>
          <Input
            id="goal-credits"
            type="number"
            inputMode="numeric"
            min={1}
            step={1}
            value={credits}
            onChange={(event) => setCredits(event.target.value)}
            aria-invalid={submitted && creditsError !== null}
            aria-describedby="goal-credits-help"
          />
          {submitted && creditsError ? (
            <FieldError id="goal-credits-help">{creditsError}</FieldError>
          ) : (
            <FieldDescription id="goal-credits-help">The step that reaches the limit still finishes, so it can go slightly over.</FieldDescription>
          )}
        </Field>
      )}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose}>
          Cancel
        </Button>
        {/* Not `disabled`, which would drop keyboard focus. */}
        <Button type="submit" aria-disabled={starting || undefined} className={cn(starting && "opacity-50")}>
          {starting && <Spinner />}
          Start
        </Button>
      </DialogFooter>
    </form>
  );
};
