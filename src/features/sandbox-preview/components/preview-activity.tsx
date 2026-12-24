"use client";

import { memo, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { CircleAlertIcon, EraserIcon, TriangleAlertIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { cn } from "@/lib/utils";

import {
  requestFailed,
  type ActivityList,
  type ConsoleEntry,
  type RequestEntry,
} from "../utils/preview-inspector";

// Everything shown here was written by the previewed app: it renders as text, never as HTML or links.

/** Sends an error to the chat; null while the agent or the chat is busy. */
type AskAgent = ((error: string) => void) | null;

const LEVELS = [
  { value: "all", label: "All" },
  { value: "warn", label: "Warnings" },
  { value: "error", label: "Errors" },
] as const;

/** Longer messages start folded. */
const FOLDED_LINES = 6;
const FOLDED_LENGTH = 500;

const AskButton = ({ error, onAsk }: { error: string; onAsk: AskAgent }) => (
  <Button
    size="sm"
    variant="link"
    className="h-auto p-0 font-sans text-xs text-muted-foreground hover:text-foreground"
    disabled={!onAsk}
    title={onAsk ? undefined : "Available when the agent finishes"}
    onClick={() => onAsk?.(error)}
  >
    Ask the agent to fix this
  </Button>
);

const Toolbar = ({
  filterLabel,
  filter,
  onFilter,
  clearLabel,
  onClear,
  children,
}: {
  filterLabel: string;
  filter: string;
  onFilter: (filter: string) => void;
  clearLabel: string;
  /** Null when there is nothing to clear. */
  onClear: (() => void) | null;
  children?: ReactNode;
}) => (
  <div className="flex h-9 shrink-0 items-center gap-2 border-b px-2 max-md:h-11">
    {children}
    <Input
      type="search"
      aria-label={filterLabel}
      placeholder="Filter"
      value={filter}
      onChange={(event) => onFilter(event.target.value)}
      className="h-7 min-w-0 flex-1 px-2 shadow-none max-md:h-9 md:text-xs"
    />
    <Button
      size="icon"
      variant="ghost"
      aria-label={clearLabel}
      title={clearLabel}
      className="size-7 text-muted-foreground hover:text-foreground max-md:size-9"
      disabled={!onClear}
      onClick={onClear ?? undefined}
    >
      <EraserIcon className="size-3.5" />
    </Button>
  </div>
);

/** Follows the newest entry, unless the user scrolled up to read. */
const Entries = ({ label, newest, children }: { label: string; newest?: number; children: ReactNode }) => {
  const ref = useRef<HTMLDivElement>(null);
  const following = useRef(true);
  useLayoutEffect(() => {
    if (ref.current && following.current) ref.current.scrollTop = ref.current.scrollHeight;
  }, [newest]);
  return (
    <div
      ref={ref}
      role="region"
      aria-label={label}
      tabIndex={0}
      onScroll={({ currentTarget: el }) => {
        following.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
      }}
      className="min-h-0 flex-1 overflow-y-auto font-mono text-xs outline-none select-text focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
    >
      {children}
    </div>
  );
};

const Empty = ({ children }: { children: ReactNode }) => (
  <p role="status" className="m-auto max-w-sm p-4 text-center text-xs text-muted-foreground">
    {children}
  </p>
);

const Skipped = ({ count, what }: { count: number; what: string }) =>
  count > 0 && (
    <p className="border-b px-3.5 py-1 font-sans text-muted-foreground">
      {count} older {what} not shown. Only the newest are kept.
    </p>
  );

const ConsoleRow = memo(function ConsoleRow({ entry: { level, text }, onAsk }: { entry: ConsoleEntry; onAsk: AskAgent }) {
  const [open, setOpen] = useState(false);
  const lines = text.split("\n");
  const long = lines.length > FOLDED_LINES || text.length > FOLDED_LENGTH;
  const shown = long && !open ? lines.slice(0, FOLDED_LINES).join("\n").slice(0, FOLDED_LENGTH) + "…" : text;
  return (
    <li
      className={cn(
        "flex gap-2 border-b px-3.5 py-1",
        level === "error" && "bg-destructive-surface",
        level === "warn" && "bg-warning-surface",
      )}
    >
      {level === "error" && <CircleAlertIcon role="img" aria-label="Error" className="mt-0.5 size-3.5 shrink-0 text-destructive" />}
      {level === "warn" && <TriangleAlertIcon role="img" aria-label="Warning" className="mt-0.5 size-3.5 shrink-0 text-warning" />}
      <div className="min-w-0 flex-1">
        <span className="whitespace-pre-wrap [overflow-wrap:anywhere]">{shown}</span>
        {(long || level === "error") && (
          <div className="flex flex-wrap gap-x-3">
            {long && (
              <Button
                size="sm"
                variant="link"
                className="h-auto p-0 font-sans text-xs text-muted-foreground hover:text-foreground"
                aria-expanded={open}
                onClick={() => setOpen(!open)}
              >
                {open ? "Show less" : "Show more"}
              </Button>
            )}
            {level === "error" && <AskButton error={text} onAsk={onAsk} />}
          </div>
        )}
      </div>
    </li>
  );
});

export const PreviewConsole = ({
  messages,
  empty,
  onClear,
  onAsk,
}: {
  messages: ActivityList<ConsoleEntry>;
  /** Why there is nothing to show, when that isn't simply a quiet app. */
  empty: string | null;
  onClear: () => void;
  onAsk: AskAgent;
}) => {
  const [level, setLevel] = useState<(typeof LEVELS)[number]["value"]>("all");
  const [filter, setFilter] = useState("");
  const words = filter.trim().toLowerCase();
  const shown = messages.entries.filter(
    (entry) => (level === "all" || entry.level === level) && entry.text.toLowerCase().includes(words),
  );
  return (
    <>
      <Toolbar
        filterLabel="Filter messages"
        filter={filter}
        onFilter={setFilter}
        clearLabel="Clear console"
        onClear={messages.entries.length ? onClear : null}
      >
        <ToggleGroup
          type="single"
          value={level}
          // Radix clears the value when the pressed item is clicked again; keep it.
          onValueChange={(next) => next && setLevel(next as typeof level)}
          aria-label="Message level"
        >
          {LEVELS.map(({ value, label }) => (
            <ToggleGroupItem key={value} value={value} className="h-7 px-2 text-xs text-muted-foreground max-md:h-9">
              {label}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </Toolbar>
      {shown.length === 0 ? (
        <Empty>
          {messages.entries.length
            ? "No messages match the filter."
            : (empty ?? "No messages yet. What your app writes with console.log shows here.")}
        </Empty>
      ) : (
        <Entries label="Console messages" newest={shown.at(-1)?.id}>
          <Skipped count={messages.skipped} what="messages" />
          <ul>
            {shown.map((entry) => (
              <ConsoleRow key={entry.id} entry={entry} onAsk={onAsk} />
            ))}
          </ul>
        </Entries>
      )}
    </>
  );
};

/** The address without the app's own origin, as the app's code writes it. */
const requestPath = (address: string, appOrigin: string | null) => {
  try {
    const url = new URL(address);
    return (url.origin === appOrigin ? "" : url.host) + url.pathname + url.search;
  } catch {
    return address;
  }
};

const requestStatus = ({ status, outcome }: RequestEntry) => {
  if (outcome === "failed") return "No answer";
  if (outcome === "cancelled") return "Cancelled";
  // An answer from another site that the browser hides from the app.
  return status || "Hidden";
};

const requestTime = (ms: number) => (ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`);

const RequestRow = memo(function RequestRow({
  entry,
  appOrigin,
  onAsk,
}: {
  entry: RequestEntry;
  appOrigin: string | null;
  onAsk: AskAgent;
}) {
  const failed = requestFailed(entry);
  const status = requestStatus(entry);
  return (
    <tr className={cn("border-b align-top", failed && "bg-destructive-surface")}>
      <td className="py-1 pr-2 pl-3.5">{entry.method}</td>
      <td title={entry.url} className="py-1 pr-2 [overflow-wrap:anywhere]">
        {requestPath(entry.url, appOrigin)}
        {failed && (
          <div>
            <AskButton error={`${entry.method} ${entry.url}: ${status}`} onAsk={onAsk} />
          </div>
        )}
      </td>
      <td className="py-1 pr-2">
        {failed ? (
          <span className="flex gap-1 text-destructive">
            <CircleAlertIcon role="img" aria-label="Failed" className="mt-0.5 size-3.5 shrink-0" />
            {status}
          </span>
        ) : (
          status
        )}
      </td>
      <td className="py-1 pr-3.5 text-right whitespace-nowrap text-muted-foreground">{requestTime(entry.ms)}</td>
    </tr>
  );
});

export const PreviewNetwork = ({
  requests,
  appOrigin,
  empty,
  onClear,
  onAsk,
}: {
  requests: ActivityList<RequestEntry>;
  appOrigin: string | null;
  /** Why there is nothing to show, when that isn't simply a quiet app. */
  empty: string | null;
  onClear: () => void;
  onAsk: AskAgent;
}) => {
  const [filter, setFilter] = useState("");
  const words = filter.trim().toLowerCase();
  const shown = requests.entries.filter((entry) =>
    `${entry.method} ${entry.url} ${requestStatus(entry)}`.toLowerCase().includes(words),
  );
  return (
    <>
      <Toolbar
        filterLabel="Filter requests"
        filter={filter}
        onFilter={setFilter}
        clearLabel="Clear requests"
        onClear={requests.entries.length ? onClear : null}
      />
      {shown.length === 0 ? (
        <Empty>
          {requests.entries.length
            ? "No requests match the filter."
            : (empty ?? "No requests yet. What your app loads with fetch or XMLHttpRequest shows here.")}
        </Empty>
      ) : (
        <Entries label="Network requests" newest={shown.at(-1)?.id}>
          <Skipped count={requests.skipped} what="requests" />
          <table className="w-full table-fixed text-left">
            <thead className="font-sans text-muted-foreground">
              <tr className="border-b">
                <th scope="col" className="w-18 py-1 pr-2 pl-3.5 font-medium">Method</th>
                <th scope="col" className="py-1 pr-2 font-medium">Path</th>
                <th scope="col" className="w-24 py-1 pr-2 font-medium">Status</th>
                <th scope="col" className="w-20 py-1 pr-3.5 text-right font-medium">Time</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((entry) => (
                <RequestRow key={entry.id} entry={entry} appOrigin={appOrigin} onAsk={onAsk} />
              ))}
            </tbody>
          </table>
        </Entries>
      )}
    </>
  );
};
