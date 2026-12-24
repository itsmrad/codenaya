"use client";

import { useEffect, useRef, useState } from "react";
import { useQuery } from "convex/react";
import { format } from "date-fns";

import { Glyph } from "@/components/glyph/glyph";
import { NeedsYouCard } from "@/components/needs-you-card";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { showBrowserNotification, useBuildSignalPreferences } from "@/hooks/use-build-signals";

import { useExpiryClock } from "../hooks/use-expiry-clock";
import { useResolveApproval } from "../hooks/use-integrations";
import {
  answerFromList,
  needsYouItems,
  notifyNewApprovals,
  providerName,
  questionsToAnnounce,
  type ApprovalDecision,
  type Outcome,
  type WaitingApproval,
} from "../needs-you";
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

/** Which of these questions the chat on this page is showing right now. */
const shownInChat = (rows: WaitingApproval[]) =>
  new Set<string>(
    rows
      .filter((row) => {
        const prompt = document.querySelector(`[data-approval-prompt="${row._id}"]`);
        // A closed chat panel keeps its content, squeezed to no width.
        return prompt?.checkVisibility({ visibilityProperty: true }) && prompt.getBoundingClientRect().width > 100;
      })
      .map((row) => row._id),
  );

/** Deny leads: refusing is the safe answer. */
const OPTIONS: { id: ApprovalDecision; label: string }[] = [
  { id: "denied", label: "Deny" },
  { id: "approved", label: "Approve this run" },
];

/** The owner's waiting questions, from any of their projects, on every signed-in page. */
export default function NeedsYou() {
  const rows = useQuery(api.integrations.listOwnPendingApprovals);
  const resolve = useResolveApproval();
  const { notifEnabled } = useBuildSignalPreferences();
  const [open, setOpen] = useState(false);
  const [held, setHeld] = useState<WaitingApproval[]>([]);
  const [outcomes, setOutcomes] = useState<Record<string, Outcome>>({});
  // Null until the page has been looked at, so a chat question never flashes here.
  const [inChat, setInChat] = useState<Set<string> | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const heard = useRef(new Set<string>());
  const content = useRef<HTMLDivElement>(null);
  const now = useExpiryClock(Boolean(rows?.length));

  const items = rows && inChat ? needsYouItems(rows, { held, outcomes, inChat, now }) : [];
  const waiting = items.filter((item) => !item.closed).length;
  // An open list stays to show what was closed; otherwise only a waiting question shows the entry.
  const visible = waiting > 0 || (open && items.length > 0);
  if (open && inChat && items.length === 0) setOpen(false);
  // What an open list has shown stays in it until it closes.
  if (open && items.some(({ row }) => !held.some((kept) => kept._id === row._id))) {
    setHeld(items.map((item) => item.row));
  }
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
      setInChat(shown);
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
      show: (options) => showBrowserNotification("Codenaya needs you", options, () => setOpen(true)),
    });
    if (next !== seen) writeSeen(next);
  }, [rows, notifEnabled]);

  // The pressed button is disabled now and dropped the focus; keep a keyboard user in the list.
  useEffect(() => {
    if (open && document.activeElement === document.body) content.current?.focus();
  }, [open, outcomes]);

  const answer = async (row: WaitingApproval, decision: ApprovalDecision) => {
    const outcome = await answerFromList(row._id, decision, resolve);
    setOutcomes((known) => ({ ...known, [row._id]: outcome }));
  };

  return (
    <>
      <p aria-live="polite" className="sr-only">
        {announcement}
      </p>
      {visible && (
        <Popover open={open} onOpenChange={setOpen}>
          {/* Off the headers, the chat box and the tab bar: under the header on narrow screens. */}
          <PopoverTrigger className="fixed right-3 z-51 flex h-10 items-center gap-2 rounded-full border border-border bg-popover px-3.5 text-sm font-medium whitespace-nowrap text-popover-foreground shadow-float outline-hidden focus-visible:ring-2 focus-visible:ring-ring max-lg:top-15 lg:bottom-4">
            <Glyph name="needsYou" size={16} />
            Needs you
            {waiting > 0 && <span className="tabular-nums">{waiting}</span>}
          </PopoverTrigger>
          <PopoverContent
            ref={content}
            align="end"
            aria-label="Needs you"
            className="flex max-h-(--radix-popover-content-available-height) w-[min(24rem,calc(100vw-1rem))] flex-col gap-4 overflow-y-auto p-2 motion-reduce:animate-none"
            // Following a card's link leaves the list behind.
            onClick={(event) => {
              if ((event.target as Element).closest("a")) setOpen(false);
            }}
          >
            {items.map(({ row, closed, note }) => (
              <div key={row._id} className="flex shrink-0 flex-col gap-1.5">
                <NeedsYouCard
                  question={`${providerName(row.providerId)} wants to run ${row.toolName}`}
                  detail={row.argsPreview}
                  options={OPTIONS}
                  closed={closed}
                  source={{ projectName: row.projectName, href: `/projects/${row.projectId}` }}
                  onAnswer={(given) => {
                    if ("optionId" in given) return answer(row, given.optionId as ApprovalDecision);
                  }}
                />
                <p className="px-1 text-xs text-muted-foreground">
                  {note ??
                    `Runs on your real ${providerName(row.providerId)} data and can't be undone here. Unanswered at ${format(row.expiresAt, "HH:mm")}, it is refused.`}
                </p>
              </div>
            ))}
          </PopoverContent>
        </Popover>
      )}
    </>
  );
}
