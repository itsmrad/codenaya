import { useEffect, useRef, useState } from "react";
import ky, { HTTPError } from "ky";
import { Loader2Icon, PlusIcon, RotateCcwIcon, XIcon } from "lucide-react";

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { DialogFooter } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { detectCredential } from "@/features/integrations/credential-guard";
import { MAX_PROMPT_LENGTH } from "@/lib/prompt-limit";

import {
  type Blueprint,
  type BlueprintRow,
  MAX_ROWS,
  MAX_ROW_ABOUT_LENGTH,
  MAX_ROW_NAME_LENGTH,
  blueprintMessage,
} from "../blueprint";
import type { DesignKitName } from "../design-kits";
import { StyleButton } from "./style-button";

/** A drafted plan with the owner's changes, and the prompt it was made for. */
export interface BlueprintDraft extends Blueprint {
  prompt: string;
  edited: boolean;
}

interface BlueprintEditorProps {
  /** The first prompt, as typed. */
  prompt: string;
  /** The same with the setup answers below it: what the plan is drafted from and goes out with. */
  request: string;
  /** Null until there is one: it is then drafted at once. */
  draft: BlueprintDraft | null;
  /** Must keep its identity: a new one would draft again. */
  onDraftChange: (draft: BlueprintDraft) => void;
  designKit?: DesignKitName;
  onDesignKitChange: (kit?: DesignKitName) => void;
  /** Left out when there are no questions to go back to. */
  onBack?: () => void;
  onSkip: () => void;
  onBuild: (message: string) => void;
}

const SECTIONS = [
  { key: "pages", title: "Pages", item: "Page", about: "What people do there", add: "Add a page" },
  { key: "data", title: "What it keeps", item: "Data", about: "Its details, such as name and phone", add: "Add data" },
] as const;

const EMPTY: Blueprint = { pages: [{ name: "", about: "" }], data: [] };
const DRAFT_FAILED = "Couldn't draft a plan. Try again, or fill it in yourself.";

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/**
 * The plan of a new app as rows to edit before the first build (#351). What is
 * typed lives with the caller, so it survives a failed draft, the way back to
 * the questions and a start that failed. Loaded when it is first opened.
 */
export const BlueprintEditor = ({
  prompt,
  request,
  draft,
  onDraftChange,
  designKit,
  onDesignKitChange,
  onBack,
  onSkip,
  onBuild,
}: BlueprintEditorProps) => {
  // The draft asked for, a new object each time. It holds its text: a style picked later must not draft again.
  const [asked, setAsked] = useState(draft ? null : { request });
  const [loading, setLoading] = useState(!draft);
  const [error, setError] = useState<string | null>(null);
  const [ready, setReady] = useState("");
  const list = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!asked) return;
    const controller = new AbortController();
    ky.post("/api/blueprint", { json: { prompt: asked.request }, timeout: 25_000, signal: controller.signal })
      .json<Blueprint>()
      .then(({ pages, data }) => {
        if (controller.signal.aborted) return;
        onDraftChange({ pages, data, prompt, edited: false });
        setReady(`The plan is ready: ${count(pages.length, "page", "pages")} and ${count(data.length, "kind", "kinds")} of data.`);
        setLoading(false);
      })
      .catch(async (failure) => {
        const body = failure instanceof HTTPError
          ? await failure.response.json<{ error?: string }>().catch(() => null)
          : null;
        if (controller.signal.aborted) return;
        setError(body?.error ?? DRAFT_FAILED);
        setLoading(false);
      });
    return () => controller.abort();
  }, [asked, prompt, onDraftChange]);

  // The rows just came into view: drafted, or kept from before.
  useEffect(() => {
    if (!loading) list.current?.querySelector("input")?.focus();
  }, [loading]);

  const draftAgain = () => {
    setError(null);
    setReady("");
    setLoading(true);
    setAsked({ request });
  };

  const rows: Blueprint = draft ?? EMPTY;
  const change = (key: keyof Blueprint, next: BlueprintRow[]) => {
    setError(null);
    onDraftChange({ pages: rows.pages, data: rows.data, [key]: next, prompt, edited: true });
  };

  const build = () => {
    const plan = blueprintMessage(rows);
    if (!plan) return;
    const message = `${request}\n\n${plan}`;
    if (detectCredential(message).detected) {
      setError("This plan holds a key. Take it out, create the project, then add the key under Environment variables or connect the service under Integrations.");
    } else if (message.length > MAX_PROMPT_LENGTH) {
      setError("Your message and this plan are too long together. Shorten one of them.");
    } else {
      onBuild(message);
    }
  };

  const again = (
    <Button type="button" variant="ghost" size="sm" onClick={draft?.edited ? undefined : draftAgain}>
      <RotateCcwIcon />
      {error ? "Try again" : "Draft again"}
    </Button>
  );

  return (
    <>
      <p role="status" className={loading ? "flex items-center gap-2 py-6 text-sm text-muted-foreground" : "sr-only"}>
        {loading ? <><Loader2Icon aria-hidden className="size-4 animate-spin motion-reduce:animate-none" />Drafting your plan</> : ready}
      </p>
      {!loading && (
        <div ref={list} className="min-w-0 space-y-6">
          {draft && draft.prompt !== prompt && (
            <p className="text-sm text-muted-foreground">You wrote this plan for an earlier message. Draft again for the new one.</p>
          )}
          {SECTIONS.map(({ key, title, item, about, add }) => (
            <section key={key} aria-label={title} className="space-y-2">
              <h3 className="text-sm font-medium">{title}</h3>
              {rows[key].length > 0 && (
                <ul className="space-y-3">
                  {rows[key].map((row, index) => {
                    const label = `${item} ${index + 1}`;
                    const set = (part: Partial<BlueprintRow>) =>
                      change(key, rows[key].map((old, at) => (at === index ? { ...old, ...part } : old)));
                    return (
                      // By place: with the row's text or a new id, typing or removing would lose the focus.
                      <li key={index} className="grid grid-cols-[minmax(0,1fr)_auto] gap-1.5">
                        <Input
                          aria-label={`${label}: name`}
                          placeholder="Name"
                          value={row.name}
                          maxLength={MAX_ROW_NAME_LENGTH}
                          onChange={(event) => set({ name: event.target.value })}
                          className="font-medium text-ellipsis"
                        />
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          aria-label={`Remove ${row.name.trim() || label}`}
                          onClick={(event) => {
                            const section = event.currentTarget.closest("section");
                            const last = index === rows[key].length - 1;
                            change(key, rows[key].filter((_, at) => at !== index));
                            // The button of the last row goes with it.
                            if (last) section?.querySelector<HTMLElement>("[data-add]")?.focus();
                          }}
                          className="relative pointer-coarse:after:absolute pointer-coarse:after:-inset-1"
                        >
                          <XIcon />
                        </Button>
                        <Textarea
                          aria-label={`${label}: ${about.toLowerCase()}`}
                          placeholder={about}
                          value={row.about}
                          maxLength={MAX_ROW_ABOUT_LENGTH}
                          rows={1}
                          onChange={(event) => set({ about: event.target.value })}
                          className="min-h-9 resize-none py-1.5"
                        />
                      </li>
                    );
                  })}
                </ul>
              )}
              <Button
                type="button"
                variant="outline"
                size="sm"
                data-add
                // Not `disabled`: that would drop the focus on the last row it adds.
                aria-disabled={rows[key].length >= MAX_ROWS[key]}
                onClick={(event) => {
                  if (rows[key].length >= MAX_ROWS[key]) return;
                  const section = event.currentTarget.closest("section");
                  change(key, [...rows[key], { name: "", about: "" }]);
                  requestAnimationFrame(() => section?.querySelector<HTMLElement>("li:last-child input")?.focus());
                }}
                className="aria-disabled:opacity-50"
              >
                <PlusIcon />
                {add}
              </Button>
            </section>
          ))}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <StyleButton
              value={designKit}
              onValueChange={onDesignKitChange}
              words={prompt}
              className="h-8 gap-2 rounded-md border px-3 text-sm font-medium outline-none hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/40"
            />
            {draft?.edited ? (
              <AlertDialog>
                <AlertDialogTrigger asChild>{again}</AlertDialogTrigger>
                <AlertDialogContent>
                  <AlertDialogHeader>
                    <AlertDialogTitle>Replace your changes?</AlertDialogTitle>
                    <AlertDialogDescription>A new draft takes the place of the rows you edited.</AlertDialogDescription>
                  </AlertDialogHeader>
                  <AlertDialogFooter>
                    <AlertDialogCancel>Keep my changes</AlertDialogCancel>
                    <AlertDialogAction onClick={draftAgain}>Replace them</AlertDialogAction>
                  </AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>
            ) : again}
          </div>
        </div>
      )}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <DialogFooter className="gap-2">
        {onBack && (
          <Button type="button" variant="ghost" onClick={onBack} className="sm:mr-auto">
            Back to the questions
          </Button>
        )}
        <Button type="button" variant="outline" onClick={onSkip}>
          Skip, just build
        </Button>
        <Button type="button" disabled={loading || !blueprintMessage(rows)} onClick={build}>
          Build this
        </Button>
      </DialogFooter>
    </>
  );
};
