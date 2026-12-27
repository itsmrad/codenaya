"use client";

import { useEffect } from "react";
import dynamic from "next/dynamic";
import { usePathname } from "next/navigation";
import { create } from "zustand";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";

import { MAX_OWN_WORDS, type SetupAnswers, type SetupQuestion, withSetupAnswers } from "../setup-questions";
import type { BlueprintDraft } from "./blueprint-editor";

const BlueprintEditor = dynamic(() => import("./blueprint-editor").then((mod) => mod.BlueprintEditor), { ssr: false });

interface SetupChoices {
  answers: SetupAnswers;
  /** The first message with the edited plan in it (#351), when they built from one. */
  message?: string;
}

/** What they chose; null for Skip; undefined when dismissed without a choice (don't build). */
type SetupOutcome = SetupChoices | null | undefined;

interface SetupAsk {
  question?: SetupQuestion;
  /** The first prompt, as typed. */
  prompt: string;
  /** Opens on the plan, for a prompt sent with "Plan pages first". */
  plan?: boolean;
  /** Differs per signed-in user: what one typed is never shown to the next. */
  owner: number;
}

const NOTHING_KEPT = { prompt: "", answers: {} as SetupAnswers, draft: null as BlueprintDraft | null };

/** The kept fields outlive the window, so a dismissed ask or a start that failed loses nothing typed. */
const useSetupQuestions = create<typeof NOTHING_KEPT & {
  resolve: ((outcome: SetupOutcome) => void) | null;
  /** The page the ask was made on. */
  askedOn: string | null;
  question?: SetupQuestion;
  view: "question" | "plan";
  owner: number;
}>()(() => ({ ...NOTHING_KEPT, resolve: null, askedOn: null, view: "question", owner: 0 }));

const finish = (outcome: SetupOutcome) => {
  const { resolve } = useSetupQuestions.getState();
  useSetupQuestions.setState({ resolve: null, askedOn: null });
  resolve?.(outcome);
};

/** The project was created: the next one starts with nothing typed. */
export const forgetSetup = () => useSetupQuestions.setState(NOTHING_KEPT);

/**
 * Opens the given setup question (#344), or the plan (#351). Resolves with the choices, or null
 * on Skip, Esc or close, which build with the prompt unchanged. Undefined
 * when a newer ask or a navigation replaced it, or the plan was closed: that caller must not build.
 */
export const askSetupQuestions = ({ question, prompt, plan, owner }: SetupAsk) =>
  new Promise<SetupOutcome>((resolve) => {
    finish(undefined);
    const last = useSetupQuestions.getState();
    const kept = last.owner === owner ? last : NOTHING_KEPT;
    useSetupQuestions.setState({
      resolve,
      askedOn: window.location.pathname,
      question,
      prompt,
      owner,
      view: "question",
      answers: {
        ...(question?.recommended ? { [question.id]: question.recommended } : {}),
        ...(kept.prompt === prompt ? kept.answers : {}),
      },
      draft: kept.draft,
    });
    if (plan) showPlan();
  });

const setDraft = (draft: BlueprintDraft) => useSetupQuestions.setState({ draft });

/** Rows they typed for another prompt stay, with a note; an untouched draft for it goes. */
const showPlan = () =>
  useSetupQuestions.setState(({ draft, prompt }) => ({
    view: "plan",
    draft: draft && (draft.edited || draft.prompt === prompt) ? draft : null,
  }));

const buildPlan = (message: string) => finish({ answers: useSetupQuestions.getState().answers, message });

const answer = (id: string, value: string) =>
  useSetupQuestions.setState(({ answers }) => ({ answers: { ...answers, [id]: value } }));

const SetupQuestionForm = ({ question: { id, label, options, recommended, ownWords } }: { question: SetupQuestion }) => {
  const { prompt, answers, draft } = useSetupQuestions();
  // With a plan for this prompt, building goes through it: its rows must not be left out unseen.
  const planned = draft?.prompt === prompt;
  const value = answers[id] ?? "";
  return (
    <form
      className="grid min-w-0 gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (planned) showPlan();
        else finish({ answers });
      }}
    >
      <ToggleGroup
        type="single"
        variant="outline"
        spacing={2}
        aria-label={label}
        value={options.includes(value) ? value : ""}
        onValueChange={(option) => answer(id, option)}
        className="w-full flex-wrap justify-start"
      >
        {options.map((option) => (
          <ToggleGroupItem key={option} value={option} className="h-auto min-h-9 max-w-full flex-none rounded-full px-4 py-1.5 text-left whitespace-normal max-sm:min-h-11">
            {option}
            {option === recommended && <span className="text-muted-foreground">(recommended)</span>}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      {ownWords && (
        <div className="space-y-2">
          <label htmlFor={`setup-own-${id}`} className="text-sm font-medium">Or say it in your own words</label>
          <Input
            id={`setup-own-${id}`}
            value={options.includes(value) ? "" : value}
            onChange={(event) => answer(id, event.target.value)}
            maxLength={MAX_OWN_WORDS}
            placeholder={ownWords}
            autoComplete="off"
            className="max-sm:h-11"
          />
        </div>
      )}
      {/* A phone has the way forward on top, and the other two side by side below it. */}
      <DialogFooter className="gap-2 max-sm:grid max-sm:grid-cols-2">
        <Button type="button" variant="ghost" onClick={() => finish(null)} className="max-sm:px-2">
          Skip, just build
        </Button>
        <Button type="button" variant={planned ? "default" : "ghost"} onClick={showPlan} className={planned ? "max-sm:px-2 sm:ml-auto" : "max-sm:px-2 sm:mr-auto"}>
          {planned ? "Back to the plan" : "Plan pages first"}
        </Button>
        {!planned && (
          <Button type="submit" className="max-sm:order-first max-sm:col-span-2">
            Start building
          </Button>
        )}
      </DialogFooter>
    </form>
  );
};

const PlanView = () => {
  const { prompt, answers, draft, question, owner } = useSetupQuestions();
  return (
    <BlueprintEditor
      // A new ask can replace an open one: it starts its own draft.
      key={`${owner}:${prompt}`}
      prompt={prompt}
      request={withSetupAnswers(prompt, answers)}
      draft={draft}
      onDraftChange={setDraft}
      onBack={question && (() => useSetupQuestions.setState({ view: "question" }))}
      onSkip={() => finish(null)}
      onBuild={buildPlan}
    />
  );
};

/** Esc or close skips the question, but never builds past a plan: its rows are kept for the next Start. */
const dismiss = () => {
  const { view, draft, prompt } = useSetupQuestions.getState();
  finish(view === "plan" || draft?.prompt === prompt ? undefined : null);
};

/** Mounted once in the root layout; `askSetupQuestions` opens it. */
export const SetupQuestionsDialog = () => {
  const open = useSetupQuestions((state) => state.resolve !== null);
  const question = useSetupQuestions((state) => state.question);
  const plan = useSetupQuestions((state) => state.view === "plan");
  // Leaving the page drops a pending ask rather than building from it.
  const pathname = usePathname();
  useEffect(() => {
    const { askedOn } = useSetupQuestions.getState();
    if (askedOn !== null && askedOn !== pathname) finish(undefined);
  }, [pathname]);
  return (
    <Dialog open={open} onOpenChange={(next) => !next && dismiss()}>
      <DialogContent
        // The question first: a field that took the focus would open the keyboard over the answers.
        onOpenAutoFocus={(event) => {
          if (plan) return;
          event.preventDefault();
          (event.currentTarget as Element).querySelector<HTMLElement>("[data-setup-title]")?.focus();
        }}
        className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-xl"
      >
        <DialogHeader className="pr-6">
          <DialogTitle data-setup-title tabIndex={-1} className="leading-snug outline-none">
            {plan ? "Your plan" : question?.label}
          </DialogTitle>
          <DialogDescription>
            {plan
              ? "Change anything that doesn't fit. The agent builds exactly these pages."
              : "One quick question. Not sure? Just go on."}
          </DialogDescription>
        </DialogHeader>
        {open && (plan ? <PlanView /> : question && <SetupQuestionForm question={question} />)}
      </DialogContent>
    </Dialog>
  );
};
