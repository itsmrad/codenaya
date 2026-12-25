"use client";

import { PlusIcon, SquareIcon } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { useRef, useState } from "react";
import { toast } from "sonner";

import { Glyph } from "@/components/glyph/glyph";
import { BOT_MARKS } from "@/components/glyph/glyphs";
import { LabelBar } from "@/components/landing/section-header";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Button, buttonVariants } from "@/components/ui/button";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Skeleton } from "@/components/ui/skeleton";
import { usePlatformModelsOrCatalog, useAiPreferences } from "@/features/ai-providers/hooks/use-ai-providers";
import { resolveCatalogModel } from "@/features/ai-providers/platform";

import { useBots, useBotsOff, useBotsPage, useRunningBotCount } from "../hooks/use-bots";
import { MAX_BOTS_PER_PROJECT } from "../limits";
import { requestError, stopAllBotRuns } from "../requests";
import { BotEditorDialog, type BotEditorTarget } from "./bot-editor-dialog";
import { BOTS_OFF_ID, HEADING_ID, focusHeading, focusHeadingFrom } from "./bot-look";
import { Pipelines } from "./bot-pipelines";
import { BotRow } from "./bot-row";
import { RunList } from "./run-list";

/** The bots page. Switched off, it is there only for someone who has bots. */
export const BotsView = () => {
  const page = useBotsPage();
  if (page === undefined) return <Loading />;
  if (page === null) notFound();
  return <Bots />;
};

const Loading = () => (
  <div className="space-y-4 px-4 py-8 sm:px-6 md:px-8" aria-busy="true" aria-label="Loading bots">
    <Skeleton className="h-9 w-40" />
    <Skeleton className="h-16" />
    <Skeleton className="h-16" />
  </div>
);

export const Bots = () => {
  const off = useBotsOff();
  const data = useBots();
  const running = useRunningBotCount() ?? 0;
  const preferences = useAiPreferences();
  const platform = usePlatformModelsOrCatalog();
  const [editing, setEditing] = useState<BotEditorTarget | null>(null);
  const [ran, setRan] = useState(false);
  if (running > 0 && !ran) setRan(true);

  if (!data) return <Loading />;
  const { projects, bots, truncated } = data;
  const create = () => setEditing({ kind: "create" });
  // The user's own default, as the chat composer starts on it.
  const defaultModel = preferences?.defaultKeyId
    ? { keyId: preferences.defaultKeyId, modelId: preferences.defaultModelId }
    : { modelId: resolveCatalogModel(platform, preferences?.defaultModelId).id };
  const newBot = (
    <Button
      onClick={off ? undefined : create}
      // Not `disabled`: a keyboard has to reach it to hear why.
      aria-disabled={off}
      aria-describedby={off ? BOTS_OFF_ID : undefined}
      className="aria-disabled:opacity-50"
    >
      <PlusIcon aria-hidden="true" />
      New bot
    </Button>
  );

  return (
    <>
      <header className="flex flex-wrap items-end justify-between gap-4 border-b px-4 py-8 sm:px-6 md:px-8 md:py-10">
        <div className="space-y-2">
          <h1
            id={HEADING_ID}
            tabIndex={-1}
            className="rounded-sm text-3xl font-semibold tracking-[-0.035em] outline-hidden focus-visible:ring-2 focus-visible:ring-ring md:text-4xl"
          >
            Bots
          </h1>
          <p className="max-w-md text-[15px] text-muted-foreground">
            Set an agent up once, run it when you like or on a schedule, and see what it did.
          </p>
        </div>
        {bots.length > 0 && newBot}
      </header>

      {off && (
        <p id={BOTS_OFF_ID} className="border-b bg-warning-surface px-4 py-3 text-sm text-warning sm:px-6 md:px-8">
          Bots are turned off. Nothing new will start. You can still stop, edit and delete.
        </p>
      )}

      {/* Always here, so a screen reader hears the first run start and the last one end. */}
      <p role="status" className="sr-only">
        {running > 0 ? `${runsText(running)} going` : ran ? "No bot runs going" : ""}
      </p>
      {running > 0 && <StopAll running={running} />}

      <section aria-label="Your bots">
        {bots.length === 0 ? (
          <Empty className="border-b py-14">
            <EmptyHeader>
              <EmptyMedia className="gap-3 text-muted-foreground">
                {BOT_MARKS.map((mark) => (
                  <Glyph key={mark} name={mark} size={20} />
                ))}
              </EmptyMedia>
              <EmptyTitle>No bots yet</EmptyTitle>
              <EmptyDescription>
                {projects.length > 0
                  ? "Give a bot a name, a job and the tools it may use. It does that job when you press Run, or on a schedule you set."
                  : "A bot works inside a project. Create a project first."}
              </EmptyDescription>
            </EmptyHeader>
            <EmptyContent>
              {projects.length > 0 ? (
                newBot
              ) : (
                <Button asChild>
                  <Link href="/">Create a project</Link>
                </Button>
              )}
            </EmptyContent>
          </Empty>
        ) : (
          projects.map((project) => {
            const own = bots.filter((bot) => bot.projectId === project._id);
            if (own.length === 0) return null;
            return (
              <section key={project._id} aria-labelledby={`project-${project._id}`}>
                <h2 className="flex items-baseline justify-between gap-3 border-b bg-well px-4 py-2.5 text-xs sm:px-6 md:px-8">
                  <Link
                    id={`project-${project._id}`}
                    href={`/projects/${project._id}`}
                    className="min-w-0 truncate rounded-sm font-medium underline-offset-4 hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-hidden"
                  >
                    {project.name}
                  </Link>
                  <span className="shrink-0 text-muted-foreground tabular-nums">
                    {own.length} of {MAX_BOTS_PER_PROJECT} bots
                  </span>
                </h2>
                <ul className="border-b">
                  {own.map((bot) => (
                    <BotRow key={bot._id} bot={bot} onEdit={(picked) => setEditing({ kind: "edit", bot: picked })} />
                  ))}
                </ul>
                <Pipelines projectId={project._id} bots={own} />
              </section>
            );
          })
        )}
        {truncated && (
          <p className="border-b px-4 py-3 text-xs text-muted-foreground sm:px-6 md:px-8">
            Only the first {bots.length} bots are shown.
          </p>
        )}
      </section>

      <section aria-label="Runs">
        <LabelBar label="Runs" />
        <RunList />
      </section>

      <BotEditorDialog
        target={editing}
        onClose={() => setEditing(null)}
        projects={projects}
        bots={bots}
        defaultModel={defaultModel}
      />
    </>
  );
};

const runsText = (running: number) => (running === 1 ? "1 bot run" : `${running} bot runs`);

export const StopAll = ({ running }: { running: number }) => {
  const strip = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  // A quick answer can come before the dialog has handed focus back.
  const stopped = useRef(false);
  const stop = async () => {
    stopped.current = false;
    try {
      await stopAllBotRuns();
      stopped.current = true;
      focusHeadingFrom(strip.current);
    } catch (error) {
      toast.error(await requestError(error));
    }
  };

  return (
    <div ref={strip} className="flex items-center justify-between gap-3 border-b bg-brand/[0.06] px-4 py-3 sm:px-6 md:px-8">
      <p className="flex items-center gap-2 text-sm font-medium">
        <Glyph name="working" animate className="text-brand-text" />
        {runsText(running)} going
      </p>
      <AlertDialog>
        <AlertDialogTrigger asChild>
          <Button ref={trigger} variant="outline" size="sm">
            <SquareIcon aria-hidden="true" className="fill-current" />
            Stop all
          </Button>
        </AlertDialogTrigger>
        <AlertDialogContent
          // The runs can end by themselves while this is open: then there is no button to go back to.
          onCloseAutoFocus={(event) => {
            if (!stopped.current && trigger.current?.isConnected) return;
            event.preventDefault();
            focusHeading();
          }}
        >
          <AlertDialogHeader>
            <AlertDialogTitle>Stop all bot runs?</AlertDialogTitle>
            <AlertDialogDescription>
              {running === 1 ? "1 bot run is" : `${running} bot runs are`} going, across all your projects. Stopping
              ends {running === 1 ? "it" : "them"} now. Files already changed stay changed.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep running</AlertDialogCancel>
            <AlertDialogAction className={buttonVariants({ variant: "destructive" })} onClick={() => void stop()}>
              Stop all
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
};
