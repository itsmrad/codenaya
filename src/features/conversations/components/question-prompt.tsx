import { useId, useState } from "react";
import { LoaderIcon } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PromptCard } from "@/features/integrations/components/prompt-card";
import { useExpiryClock } from "@/features/integrations/hooks/use-expiry-clock";
import { useAnswerQuestion, useWaitingQuestions } from "@/features/integrations/hooks/use-run-questions";
import type { WaitingQuestion } from "@/features/integrations/needs-you";
import { classifyEnvKey } from "@/features/integrations/env-keys";
import { publicSecretError, saveErrorMessage, useSaveEnvVar } from "@/features/projects/hooks/use-save-env-var";
import { convexErrorMessage } from "@/lib/convex-error";

import type { Id } from "../../../../convex/_generated/dataModel";
import { ENV_VAR_SAVED, ENV_VAR_SKIPPED, MAX_ANSWER_LENGTH } from "../run-questions";

/** What the agent asks in this project's runs. Like an approval, it shows whichever chat is open. */
export const QuestionPrompt = ({ projectId }: { projectId: Id<"projects"> }) => {
  const questions = useWaitingQuestions().filter((question) => question.projectId === projectId);
  const now = useExpiryClock(questions.length > 0);
  if (questions.length === 0) return null;
  return (
    <div className="flex flex-col gap-2">
      {questions.map((question) =>
        question.envVarName ? (
          <EnvVarCard key={question._id} question={question} name={question.envVarName} now={now} />
        ) : (
          <QuestionCard key={question._id} question={question} now={now} />
        ),
      )}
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

/**
 * Asks for an environment variable. The value goes from this field to the
 * project's variables, as from their panel; the agent is only told that it is saved.
 */
const EnvVarCard = ({ question, name, now }: { question: WaitingQuestion; name: string; now: number }) => {
  const answer = useAnswerQuestion();
  const save = useSaveEnvVar(question.projectId);
  const valueId = useId();
  const noteId = useId();
  const [value, setValue] = useState("");
  const [sending, setSending] = useState<typeof ENV_VAR_SAVED | typeof ENV_VAR_SKIPPED | null>(null);
  const [tooLate, setTooLate] = useState(false);
  const isBusy = sending !== null;
  const isPublic = classifyEnvKey(name) === "public";

  const tell = async (optionId: typeof ENV_VAR_SAVED | typeof ENV_VAR_SKIPPED) => {
    const isSaved = optionId === ENV_VAR_SAVED;
    try {
      const result = await answer({ id: question._id, optionId });
      if (result === "expired") setTooLate(true);
      if (result !== "recorded" && isSaved) toast.info(`Saved ${name}. The agent had stopped waiting, so tell it to go on.`);
    } catch (error) {
      toast.error(convexErrorMessage(error, isSaved
        ? `Saved ${name}, but the agent could not be told. Please try again.`
        : "Unable to send your answer. Please try again."));
    }
  };

  const submit = async () => {
    // A copied key often brings a space along.
    const key = value.trim();
    const refused = publicSecretError(name, key);
    if (refused) return void toast.error(refused);
    setSending(ENV_VAR_SAVED);
    try {
      await save(name, key);
    } catch (error) {
      toast.error(await saveErrorMessage(error, name));
      setSending(null);
      return;
    }
    await tell(ENV_VAR_SAVED);
    setSending(null);
  };

  const skip = async () => {
    setSending(ENV_VAR_SKIPPED);
    await tell(ENV_VAR_SKIPPED);
    setSending(null);
  };

  return (
    <PromptCard
      id={question._id}
      kind="question"
      label={`The agent asks for ${name}`}
      title={question.question}
      note={question.detail}
      waiting="Waiting for the value"
      lapsed="The agent stopped waiting. You can still add it under Environment variables."
      expiresAt={question.expiresAt}
      now={now}
      isExpired={question.expiresAt <= now || tooLate}
    >
      <form
        className="space-y-2 pt-0.5"
        autoComplete="off"
        onSubmit={(event) => {
          event.preventDefault();
          if (value.trim() && !isBusy) void submit();
        }}
      >
        <label htmlFor={valueId} className="sr-only">
          Value for {name}
        </label>
        <Input
          id={valueId}
          type="password"
          value={value}
          onChange={(event) => setValue(event.target.value)}
          aria-describedby={noteId}
          placeholder="Paste the value here"
          autoComplete="off"
          spellCheck={false}
          className="h-8 bg-background font-mono pointer-coarse:h-11"
        />
        <p id={noteId} className="text-xs leading-relaxed text-muted-foreground">
          {isPublic
            ? "The agent never sees it. Everyone who opens your app can read it, because the name is public."
            : "Stored encrypted with this project. The agent never sees it."}
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <Button type="submit" size="sm" className="pointer-coarse:h-11" disabled={isBusy || !value.trim()}>
            {sending === ENV_VAR_SAVED && <LoaderIcon aria-hidden="true" className="size-3.5 animate-spin" />}
            Save
          </Button>
          <Button type="button" size="sm" variant="outline" className="pointer-coarse:h-11" disabled={isBusy} onClick={() => void skip()}>
            {sending === ENV_VAR_SKIPPED && <LoaderIcon aria-hidden="true" className="size-3.5 animate-spin" />}
            Not now
          </Button>
        </div>
      </form>
    </PromptCard>
  );
};
