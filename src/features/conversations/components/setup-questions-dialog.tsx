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

import type { DesignKitName } from "../design-kits";
import { MAX_OWN_WORDS, type SetupAnswers, type SetupQuestion, withSetupAnswers } from "../setup-questions";
import type { BlueprintDraft } from "./blueprint-editor";

const BlueprintEditor = dynamic(() => import("./blueprint-editor").then((mod) => mod.BlueprintEditor), { ssr: false });
const StyleWorlds = dynamic(() => import("./style-worlds").then((mod) => mod.StyleWorlds), {
  ssr: false,
  // As high as the cards, so nothing jumps when they come.
  loading: () => <div className="h-100 rounded-lg bg-muted" />,
});

export interface SetupChoices {
  answers: SetupAnswers;
  /** The first message with the edited plan in it (#351), when they built from one. */
  message?: string;
  designKit?: DesignKitName;
  /** The picked style card: the seed says which of the world's colours it had. */
  styleWorld?: { name: string; seed: string };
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

/**
 * `designKit` is the style as it stands, `askedKit` the one the prompt box came with.
 * `seed` and `passed` say which style cards are shown.
 */
const NOTHING_KEPT = { prompt: "", answers: {} as SetupAnswers, draft: null as BlueprintDraft | null, designKit: undefined as DesignKitName | undefined, askedKit: undefined as DesignKitName | undefined, seed: "", passed: [] as string[] };

/** The kept fields outlive the window, so a dismissed ask or a start that failed loses nothing typed. */
const useSetupQuestions = create<typeof NOTHING_KEPT & {
  resolve: ((outcome: SetupOutcome) => void) | null;
  /** The page the ask was made on. */
  askedOn: string | null;
  questions: readonly SetupQuestion[];
  /** Which question is shown. */
  step: number;
  view: "questions" | "plan";
  owner: number;
}>()(() => ({ ...NOTHING_KEPT, resolve: null, askedOn: null, questions: [], step: 0, view: "questions", owner: 0 }));

const finish = (outcome: SetupOutcome) => {
  const { resolve } = useSetupQuestions.getState();
  useSetupQuestions.setState({ resolve: null, askedOn: null });
  resolve?.(outcome);
};

/** The project was created: the next one starts with nothing typed. */
export const forgetSetup = () => useSetupQuestions.setState(NOTHING_KEPT);

/** A question's recommended answer is picked once it is shown, never for one they did not see. */
const recommendedFor = (question?: SetupQuestion): SetupAnswers => (question?.recommended ? { [question.id]: question.recommended } : {});

const goTo = (step: number) => {
  useSetupQuestions.setState(({ questions, answers }) => ({ step, answers: { ...recommendedFor(questions[step]), ...answers } }));
  // The button that was pressed may be gone, and the new question has to be read out.
  requestAnimationFrame(() => document.querySelector<HTMLElement>("[data-setup-title]")?.focus());
};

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
      step: 0,
      answers: {
        ...recommendedFor(questions[0]),
        ...(same ? kept.answers : {}),
        ...(designKit ? { style: "", world: "" } : {}),
      },
      seed: same && kept.seed ? kept.seed : Math.random().toString(36).slice(2),
      passed: same ? kept.passed : [],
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

const pickedWorld = ({ world }: SetupAnswers, seed: string) => (world ? { styleWorld: { name: world, seed } } : {});

/** A style picked from the gallery replaces the one from the questions. */
const planAnswers = ({ answers, designKit }: Pick<typeof NOTHING_KEPT, "answers" | "designKit">) =>
  designKit ? { ...answers, style: "", world: "" } : answers;

const buildPlan = (message: string) => {
  const state = useSetupQuestions.getState();
  const answers = planAnswers(state);
  finish({ answers, message, designKit: state.designKit, ...pickedWorld(answers, state.seed) });
};

const answer = (id: string, value: string) =>
  useSetupQuestions.setState(({ answers }) => ({
    answers: {
      ...answers,
      [id]: value,
      // Another purpose brings other cards.
      ...(id === "purpose" ? { world: "" } : {}),
    },
  }));

const SetupQuestionForm = ({ question: { id, label, options, recommended, ownWords } }: { question: SetupQuestion }) => {
  const { prompt, answers, seed, passed, step, questions, draft } = useSetupQuestions();
  // With a plan for this prompt, building goes through it: its rows must not be left out unseen.
  const planned = draft?.prompt === prompt;
  const last = step === questions.length - 1;
  const value = answers[id] ?? "";
  return (
    <form
      // Another question starts with an empty field, not with the text of the one before.
      key={id}
      className="grid min-w-0 gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (!last) goTo(step + 1);
        else if (planned) showPlan();
        else finish({ answers, ...pickedWorld(answers, seed) });
      }}
    >
      {id === "style" ? (
        <StyleWorlds
          words={[prompt, answers.purpose].filter(Boolean).join("\n")}
          seed={seed}
          passed={passed}
          value={answers.world ?? ""}
          onPick={(world) => answer("world", world)}
          onPass={(names) => {
            answer("world", "");
            useSetupQuestions.setState({ passed: names });
          }}
        />
      ) : (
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
      )}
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
        {step > 0 && (
          <Button type="button" variant="outline" onClick={() => goTo(step - 1)} className="max-sm:order-first">
            Back
          </Button>
        )}
        {!(last && planned) && (
          <Button type="submit" variant={planned ? "outline" : "default"} className={step > 0 ? "max-sm:-order-1" : "max-sm:order-first max-sm:col-span-2"}>
            {last ? "Start building" : "Next"}
          </Button>
        )}
      </DialogFooter>
    </form>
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
  const question = useSetupQuestions(({ questions, step }) => questions[step]);
  const count = useSetupQuestions(({ questions }) => questions.length);
  const step = useSetupQuestions((state) => state.step);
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
              : `${count > 1 ? `Question ${step + 1} of ${count}` : "One quick question"}. Not sure? Just go on.`}
          </DialogDescription>
        </DialogHeader>
        {open && (plan ? <PlanView /> : question && <SetupQuestionForm question={question} />)}
      </DialogContent>
    </Dialog>
  );
};
