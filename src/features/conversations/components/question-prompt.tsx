import { useId, useState } from "react";
import { LoaderIcon } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PromptCard } from "@/features/integrations/components/prompt-card";
import { useExpiryClock } from "@/features/integrations/hooks/use-expiry-clock";
import { useAnswerQuestion, useWaitingQuestions } from "@/features/integrations/hooks/use-run-questions";
import type { WaitingQuestion } from "@/features/integrations/needs-you";
import { convexErrorMessage } from "@/lib/convex-error";

import type { Id } from "../../../../convex/_generated/dataModel";
import { MAX_ANSWER_LENGTH } from "../run-questions";

/** What the agent asks in this project's runs. Like an approval, it shows whichever chat is open. */
export const QuestionPrompt = ({ projectId }: { projectId: Id<"projects"> }) => {
  const questions = useWaitingQuestions().filter((question) => question.projectId === projectId);
  const now = useExpiryClock(questions.length > 0);
  if (questions.length === 0) return null;
  return (
    <div className="flex flex-col gap-2">
      {questions.map((question) => (
        <QuestionCard key={question._id} question={question} now={now} />
      ))}
    </div>
  );
};

const QuestionCard = ({ question, now }: { question: WaitingQuestion; now: number }) => {
  const answer = useAnswerQuestion();
  const textId = useId();
  const [text, setText] = useState("");
  // The option being sent, or "" for the user's own words. The answered card leaves with the list.
  const [sending, setSending] = useState<string | null>(null);
  const [tooLate, setTooLate] = useState(false);
  const isBusy = sending !== null;

  const send = async (given: { optionId: string } | { text: string }) => {
    setSending("optionId" in given ? given.optionId : "");
    try {
      const result = await answer({ id: question._id, ...given });
      if (result === "expired") {
        setTooLate(true);
        toast.error("Your answer came too late. The agent had stopped waiting.");
      } else if (result === "answered") {
        toast.error("This question was already answered.");
      }
    } catch (error) {
      toast.error(convexErrorMessage(error, "Unable to send your answer. Please try again."));
    } finally {
      setSending(null);
    }
  };

  return (
    <PromptCard
      id={question._id}
      kind="question"
      label={`The agent asks: ${question.question}`}
      title={question.question}
      detail={question.detail ? { label: "Details", text: question.detail } : undefined}
      waiting="Waiting for your answer"
      lapsed="The agent stopped waiting for an answer."
      expiresAt={question.expiresAt}
      now={now}
      isExpired={question.expiresAt <= now || tooLate}
    >
      {question.options.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 pt-0.5">
          {question.options.map(({ id, label }) => (
            <Button
              key={id}
              type="button"
              size="sm"
              variant="outline"
              className="h-auto min-h-8 max-w-full whitespace-normal py-1.5 text-left wrap-anywhere"
              disabled={isBusy}
              onClick={() => void send({ optionId: id })}
            >
              {sending === id && <LoaderIcon aria-hidden="true" className="size-3.5 animate-spin" />}
              {label}
            </Button>
          ))}
        </div>
      )}
      {question.allowText && (
        <form
          className="flex items-center gap-2 pt-0.5"
          onSubmit={(event) => {
            event.preventDefault();
            if (text.trim() && !isBusy) void send({ text });
          }}
        >
          <label htmlFor={textId} className="sr-only">
            Your answer
          </label>
          <Input
            id={textId}
            value={text}
            onChange={(event) => setText(event.target.value)}
            maxLength={MAX_ANSWER_LENGTH}
            placeholder={question.options.length > 0 ? "Or type your answer" : "Your answer"}
            className="h-8 min-w-0 flex-1 bg-background"
          />
          <Button type="submit" size="sm" variant="outline" disabled={isBusy || !text.trim()}>
            {sending === "" && <LoaderIcon aria-hidden="true" className="size-3.5 animate-spin" />}
            Send answer
          </Button>
        </form>
      )}
    </PromptCard>
  );
};
