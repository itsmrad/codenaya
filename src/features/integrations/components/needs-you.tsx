"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { useQueries } from "convex/react";
import { format } from "date-fns";
import { toast } from "sonner";

import { Glyph } from "@/components/glyph/glyph";
import { NeedsYouCard } from "@/components/needs-you-card";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { showBrowserNotification, useBuildSignalPreferences } from "@/hooks/use-build-signals";
import { convexErrorMessage } from "@/lib/convex-error";

import { useExpiryClock } from "../hooks/use-expiry-clock";
import { useResolveApproval } from "../hooks/use-integrations";
import { useAnswerQuestion, useWaitingQuestions } from "../hooks/use-run-questions";
import {
  answerFromList,
  answerQuestionFromList,
  isQuestion,
  latchElsewhere,
  needsYouItems,
  notifyNewApprovals,
  providerName,
  questionsToAnnounce,
  shownInChat,
  type ApprovalDecision,
  type Outcome,
  type WaitingApproval,
  type WaitingQuestion,
  type WaitingRow,
} from "../needs-you";
import { getNeedsYouSlots, useNeedsYouSlots } from "./needs-you-slot";
import { api } from "../../../../convex/_generated/api";

const SEEN_KEY = "codenaya:needs-you-seen";

const readSeen = (): string[] => {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(SEEN_KEY) ?? "[]");
    return Array.isArray(stored) ? stored.filter((id) => typeof id === "string") : [];
  } catch {
    return [];
  }
};

const writeSeen = (seen: string[]) => {
  try {
    localStorage.setItem(SEEN_KEY, JSON.stringify(seen));
  } catch {
    // Storage is off: the tag still keeps tabs to one notification.
  }
};

const idsOutside = (rows: WaitingRow[], shown: ReadonlySet<string>) =>
  new Set<string>(rows.filter((row) => !shown.has(row._id)).map((row) => row._id));

/** Deny leads: refusing is the safe answer. */
const OPTIONS: { id: ApprovalDecision; label: string }[] = [
  { id: "denied", label: "Deny" },
  { id: "approved", label: "Approve this run" },
];

// One object for good: a new one each render makes `useQueries` loop.
const QUERIES = { waiting: { query: api.integrations.listOwnPendingApprovals, args: {} } };

/** The owner's waiting questions, from any of their projects, on every signed-in page. */
export default function NeedsYou() {
  // `useQueries` returns a failure instead of throwing it: this sits above every
  // page, so a throw here would take the whole app down.
  const result = useQueries(QUERIES).waiting;
  const approvals = result instanceof Error ? undefined : (result as WaitingApproval[] | undefined);
  const questions = useWaitingQuestions();
  // The effects below run again for a new array.
  const rows = useMemo<WaitingRow[] | undefined>(() => approvals && [...approvals, ...questions], [approvals, questions]);
  const resolve = useResolveApproval();
  const answerQuestion = useAnswerQuestion();
  const router = useRouter();
  const slots = useNeedsYouSlots();
  const { notifEnabled } = useBuildSignalPreferences();
  const [openSlot, setOpenSlot] = useState<HTMLElement | null>(null);
  const [held, setHeld] = useState<WaitingRow[]>([]);
  const [outcomes, setOutcomes] = useState<Record<string, Outcome>>({});
  // Empty until the page has been looked at, so a question the chat has already
  // drawn never shows here. One it draws later leaves at the next tick.
  const [offChat, setOffChat] = useState<ReadonlySet<string>>(new Set());
  const [announcement, setAnnouncement] = useState<{ id: string; text: string } | null>(null);
  const heard = useRef(new Set<string>());
  const content = useRef<HTMLDivElement>(null);
  const now = useExpiryClock(Boolean(rows?.length));
  const rowsRef = useRef(rows);
  useEffect(() => {
    rowsRef.current = rows;
  }, [rows]);

  // Leaving the page takes its header, and the list, with it.
  const open = openSlot !== null && slots.includes(openSlot);
  if (openSlot && !open) setOpenSlot(null);
  const items = rows ? needsYouItems(rows, { held, outcomes, offChat, now }) : [];
  const waiting = items.filter((item) => !item.closed).length;
  // An open list stays to show what was closed; otherwise only a waiting question shows the entry.
  const visible = waiting > 0 || (open && items.length > 0);
  if (open && items.length === 0) setOpenSlot(null);
  // What an open list has shown stays in it until it closes.
  if (open && items.some(({ row }) => !held.some((kept) => kept._id === row._id))) {
    setHeld(items.map((item) => item.row));
  }
  const latched = rows ? latchElsewhere(outcomes, { held, rows, now }) : outcomes;
  if (latched !== outcomes) setOutcomes(latched);
  // Every way of closing lands here: Escape, a card's link, or nothing left to show.
  if (!open && held.length > 0) {
    setHeld([]);
    setOutcomes({});
  }

  // Each tick, because the chat can be closed, switched away from or left.
  useEffect(() => {
    if (!rows) return;
    // After the chat has drawn a question that arrived in the same update.
    const timer = setTimeout(() => {
      const shown = shownInChat(rows);
      setOffChat(idsOutside(rows, shown));
      const message = questionsToAnnounce(rows, { heard: heard.current, inChat: shown, now: Date.now() });
      if (message) setAnnouncement(message);
    }, 300);
    return () => clearTimeout(timer);
  }, [rows, now]);

  useEffect(() => {
    if (!rows) return;
    const seen = readSeen();
    const next = notifyNewApprovals(rows, {
      seen,
      now: Date.now(),
      hidden: document.visibilityState === "hidden",
      enabled: notifEnabled,
      show: (options, projectId) =>
        showBrowserNotification("Codenaya needs you", options, () => {
          // The header on screen; a page without one goes to the project's chat.
          // Its parent is measured: an empty slot has no box of its own.
          const slot = getNeedsYouSlots().find((node) => node.parentElement?.getClientRects().length);
          if (!slot) return router.push(`/projects/${projectId}`);
          // The click can beat the first look, and a list with nothing in it closes.
          const current = rowsRef.current;
          if (!current) return;
          setOffChat(idsOutside(current, shownInChat(current)));
          setOpenSlot(slot);
        }),
    });
    if (next !== seen) writeSeen(next);
  }, [rows, notifEnabled, router]);

  // The pressed button is disabled now and dropped the focus; keep a keyboard user in the list.
  useEffect(() => {
    if (open && document.activeElement === document.body) content.current?.focus();
  }, [open, outcomes]);

  const answer = async (row: WaitingApproval, decision: ApprovalDecision) => {
    const outcome = await answerFromList(row._id, decision, resolve);
    setOutcomes((known) => ({ ...known, [row._id]: outcome }));
  };

  const answerOwn = async ({ _id: id }: WaitingQuestion, given: { optionId: string } | { text: string }) => {
    try {
      const outcome = await answerQuestionFromList(id, given, answerQuestion);
      setOutcomes((known) => ({ ...known, [id]: outcome }));
    } catch (error) {
      // The card says that it was not sent; this says why.
      toast.error(convexErrorMessage(error, "Unable to send your answer. Please try again."));
      throw error;
    }
  };

  // A header can have a slot per layout; CSS shows one, and only that one can be opened.
  const entry = (slot: HTMLElement) => (
    <Popover open={openSlot === slot} onOpenChange={(next) => setOpenSlot(next ? slot : null)}>
      <PopoverTrigger
        data-needs-you
        aria-label={`Needs you ${waiting}`}
        className="flex items-center gap-1.5 font-medium whitespace-nowrap text-foreground outline-hidden transition-colors hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
      >
        <Glyph name="needsYou" size={16} />
        <span data-label className="hidden">
          Needs you
        </span>
        <span className="tabular-nums">{waiting}</span>
      </PopoverTrigger>
      {/* Below the header, so the list grows downward and new questions go under the ones shown. */}
      <PopoverContent
        ref={content}
        side="bottom"
        align="end"
        aria-label="Needs you"
        className="flex max-h-(--radix-popover-content-available-height) w-[min(24rem,calc(100vw-1rem))] flex-col gap-4 overflow-y-auto p-2 [scrollbar-gutter:stable] motion-reduce:animate-none"
        // Following a card's link leaves the list behind.
        onClick={(event) => {
          if ((event.target as Element).closest("a")) setOpenSlot(null);
        }}
      >
        {items.map(({ row, closed, note }) => (
          <div key={row._id} className="flex shrink-0 flex-col gap-1.5">
            <NeedsYouCard
              {...(isQuestion(row)
                ? { question: row.question, detail: row.detail, options: row.options, allowText: row.allowText }
                : { question: `${providerName(row)} wants to run ${row.toolName}`, detail: row.argsPreview, options: OPTIONS })}
              closed={closed}
              source={{ projectName: row.projectName, href: `/projects/${row.projectId}` }}
              onAnswer={(given) => {
                if (isQuestion(row)) return answerOwn(row, given);
                if ("optionId" in given) return answer(row, given.optionId as ApprovalDecision);
              }}
            />
            {/* Both texts share one cell, so closing a card doesn't move the ones below. */}
            <p className="grid px-1 text-xs text-muted-foreground *:[grid-area:1/1]">
              <span className={note ? "invisible" : undefined}>
                {isQuestion(row)
                  ? `The agent waits for your answer until ${format(row.expiresAt, "HH:mm")}.`
                  : `Runs on your real ${providerName(row)} data and can't be undone here. Unanswered at ${format(row.expiresAt, "HH:mm")}, it is refused.`}
              </span>
              {note && <span>{note}</span>}
            </p>
          </div>
        ))}
      </PopoverContent>
    </Popover>
  );

  return (
    <>
      <p aria-live="polite" className="sr-only">
        {announcement && <span key={announcement.id}>{announcement.text}</span>}
      </p>
      {visible && slots.map((slot, index) => createPortal(entry(slot), slot, String(index)))}
    </>
  );
}
