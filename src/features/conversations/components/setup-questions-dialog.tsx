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
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";

import type { DesignKitName } from "../design-kits";
import { type SetupAnswers, type SetupQuestion, withSetupAnswers } from "../setup-questions";
import type { BlueprintDraft } from "./blueprint-editor";

const BlueprintEditor = dynamic(() => import("./blueprint-editor").then((mod) => mod.BlueprintEditor), { ssr: false });

export interface SetupChoices {
  answers: SetupAnswers;
  /** The first message with the edited plan in it (#351), when they built from one. */
  message?: string;
  designKit?: DesignKitName;
}

/** What they chose; null for Skip; undefined when dismissed without a choice (don't build). */
type SetupOutcome = SetupChoices | null | undefined;

interface SetupAsk {
  questions: readonly SetupQuestion[];
  /** The first prompt, as typed. */
  prompt: string;
  designKit?: DesignKitName;
  /** Opens on the plan, for a prompt sent with "Plan pages first". */
  plan?: boolean;
  /** Differs per signed-in user: what one typed is never shown to the next. */
  owner: number;
}

/** `designKit` is the style as it stands, `askedKit` the one the prompt box came with. */
const NOTHING_KEPT = { prompt: "", answers: {} as SetupAnswers, draft: null as BlueprintDraft | null, designKit: undefined as DesignKitName | undefined, askedKit: undefined as DesignKitName | undefined };

/** The kept fields outlive the window, so a dismissed ask or a start that failed loses nothing typed. */
const useSetupQuestions = create<typeof NOTHING_KEPT & {
  resolve: ((outcome: SetupOutcome) => void) | null;
  /** The page the ask was made on. */
  askedOn: string | null;
  questions: readonly SetupQuestion[];
  view: "questions" | "plan";
  owner: number;
}>()(() => ({ ...NOTHING_KEPT, resolve: null, askedOn: null, questions: [], view: "questions", owner: 0 }));

const finish = (outcome: SetupOutcome) => {
  const { resolve } = useSetupQuestions.getState();
  useSetupQuestions.setState({ resolve: null, askedOn: null });
  resolve?.(outcome);
};

/** The project was created: the next one starts with nothing typed. */
export const forgetSetup = () => useSetupQuestions.setState(NOTHING_KEPT);

/**
 * Opens the given setup questions (#344), or the plan (#351). Resolves with the choices, or null
 * on Skip, Esc or close, which build with the prompt unchanged. Undefined
 * when a newer ask or a navigation replaced it, or the plan was closed: that caller must not build.
 */
export const askSetupQuestions = ({ questions, prompt, designKit, plan, owner }: SetupAsk) =>
  new Promise<SetupOutcome>((resolve) => {
    finish(undefined);
    const last = useSetupQuestions.getState();
    const kept = last.owner === owner ? last : NOTHING_KEPT;
    const same = kept.prompt === prompt;
    useSetupQuestions.setState({
      resolve,
      askedOn: window.location.pathname,
      questions,
      prompt,
      owner,
      view: "questions",
      // The recommended options start picked, so one click builds with them.
      answers: {
        ...Object.fromEntries(questions.flatMap(({ id, recommended }) => (recommended ? [[id, recommended]] : []))),
        ...(same ? kept.answers : {}),
      },
      designKit: same && kept.askedKit === designKit ? kept.designKit : designKit,
      askedKit: designKit,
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

/** A style picked from the gallery replaces the answer in words. */
const planAnswers = ({ answers, designKit }: Pick<typeof NOTHING_KEPT, "answers" | "designKit">) =>
  designKit ? { ...answers, style: "" } : answers;

const buildPlan = (message: string) => {
  const state = useSetupQuestions.getState();
  finish({ answers: planAnswers(state), message, designKit: state.designKit });
};

const SetupQuestionsForm = ({ questions }: { questions: readonly SetupQuestion[] }) => {
  const answers = useSetupQuestions((state) => state.answers);
  // With a plan for this prompt, building goes through it: its rows must not be left out unseen.
  const planned = useSetupQuestions(({ draft, prompt }) => draft?.prompt === prompt);
  return (
    <>
      {questions.map(({ id, label, options, recommended }) => (
        <div key={id} className="min-w-0 space-y-2">
          <p id={`setup-question-${id}`} className="text-sm font-medium">
            {label}
          </p>
          <ToggleGroup
            type="single"
            variant="outline"
            spacing={2}
            aria-labelledby={`setup-question-${id}`}
            value={answers[id] ?? ""}
            onValueChange={(value) => useSetupQuestions.setState({ answers: { ...answers, [id]: value } })}
            className="w-full flex-wrap justify-start"
          >
            {options.map((option) => (
              <ToggleGroupItem key={option} value={option} className="h-8 flex-none rounded-full px-3 text-xs">
                {option}
                {option === recommended && <span className="text-muted-foreground">(recommended)</span>}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        </div>
      ))}
      <DialogFooter className="gap-2">
        <Button type="button" variant="outline" onClick={() => finish(null)}>
          Skip, just build
        </Button>
        <Button type="button" variant={planned ? "default" : "outline"} onClick={showPlan}>
          {planned ? "Back to the plan" : "Plan pages first"}
        </Button>
        {!planned && (
          <Button type="button" onClick={() => finish({ answers })}>
            Build with these answers
          </Button>
        )}
      </DialogFooter>
    </>
  );
};

const PlanView = () => {
  const { prompt, answers, draft, designKit, questions, owner } = useSetupQuestions();
  return (
    <BlueprintEditor
      // A new ask can replace an open one: it starts its own draft.
      key={`${owner}:${prompt}`}
      prompt={prompt}
      request={withSetupAnswers(prompt, planAnswers({ answers, designKit }))}
      draft={draft}
      onDraftChange={setDraft}
      designKit={designKit}
      onDesignKitChange={(kit) => useSetupQuestions.setState({ designKit: kit })}
      onBack={questions.length ? () => useSetupQuestions.setState({ view: "questions" }) : undefined}
      onSkip={() => finish(null)}
      onBuild={buildPlan}
    />
  );
};

/** Esc or close skips the questions, but never builds past a plan: its rows are kept for the next Start. */
const dismiss = () => {
  const { view, draft, prompt } = useSetupQuestions.getState();
  finish(view === "plan" || draft?.prompt === prompt ? undefined : null);
};

/** Mounted once in the root layout; `askSetupQuestions` opens it. */
export const SetupQuestionsDialog = () => {
  const open = useSetupQuestions((state) => state.resolve !== null);
  const questions = useSetupQuestions((state) => state.questions);
  const plan = useSetupQuestions((state) => state.view === "plan");
  // Leaving the page drops a pending ask rather than building from it.
  const pathname = usePathname();
  useEffect(() => {
    const { askedOn } = useSetupQuestions.getState();
    if (askedOn !== null && askedOn !== pathname) finish(undefined);
  }, [pathname]);
  return (
    <Dialog open={open} onOpenChange={(next) => !next && dismiss()}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{plan ? "Your plan" : "A few quick choices"}</DialogTitle>
          <DialogDescription>
            {plan
              ? "Change anything that doesn't fit. The agent builds exactly these pages."
              : "Pick what fits before the first build, or skip and the agent uses sensible defaults."}
          </DialogDescription>
        </DialogHeader>
        {open && (plan ? <PlanView /> : <SetupQuestionsForm questions={questions} />)}
      </DialogContent>
    </Dialog>
  );
};
