import { z } from "zod";

/** Entries of one kind in one post, and what the page keeps until the IDE asks. */
const MAX_BATCH = 100;
/** Entries of one kind the IDE keeps, in memory only. */
export const MAX_ENTRIES = 500;

const batchOf = <Entry extends z.ZodType>(entry: Entry) =>
  z.object({ entries: z.array(entry).max(MAX_BATCH), skipped: z.number().int().nonnegative() });

const consoleEntry = z.object({
  level: z.enum(["log", "info", "warn", "error", "debug"]),
  text: z.string().max(4096),
});
const requestEntry = z.object({
  method: z.string().max(16),
  url: z.string().max(1024),
  /** 0 when there is none: no answer, or one the browser hides from the app. */
  status: z.number().int().min(0).max(999),
  outcome: z.enum(["done", "failed", "cancelled"]),
  ms: z.number().int().nonnegative(),
});

/** What one post of the inspector carries. Written by the app's page, so untrusted. */
export const activityBatch = { messages: batchOf(consoleEntry), requests: batchOf(requestEntry) };

export type ConsoleEntry = z.infer<typeof consoleEntry>;
export type RequestEntry = z.infer<typeof requestEntry>;
export type ActivityBatch = { messages: Batch<ConsoleEntry>; requests: Batch<RequestEntry> };
type Batch<Entry> = { entries: Entry[]; skipped: number };

/** Entries the IDE shows; `skipped` counts those left out on the way or since. */
export type ActivityList<Entry> = { entries: (Entry & { id: number })[]; skipped: number };
export type AppActivity = { messages: ActivityList<ConsoleEntry>; requests: ActivityList<RequestEntry> };

export const NO_ACTIVITY: AppActivity = {
  messages: { entries: [], skipped: 0 },
  requests: { entries: [], skipped: 0 },
};

const append = <Entry,>(list: ActivityList<Entry>, batch: Batch<Entry>): ActivityList<Entry> => {
  if (!batch.entries.length && !batch.skipped) return list;
  const next = (list.entries.at(-1)?.id ?? 0) + 1;
  const all = [...list.entries, ...batch.entries.map((entry, index) => ({ ...entry, id: next + index }))];
  const entries = all.slice(-MAX_ENTRIES);
  return { entries, skipped: list.skipped + batch.skipped + all.length - entries.length };
};

export const addActivity = (activity: AppActivity, batch: ActivityBatch): AppActivity => ({
  messages: append(activity.messages, batch.messages),
  requests: append(activity.requests, batch.requests),
});

export const requestFailed = ({ status, outcome }: Pick<RequestEntry, "status" | "outcome">) =>
  outcome === "failed" || status >= 400;

/**
 * Runs inside the previewed app, started by `installPreviewBridge`: notes what the
 * app writes to the console and the requests it makes with fetch and XMLHttpRequest.
 * Never bodies, headers or cookies. Returns the switch for sending: while it is off,
 * the page keeps only the last entries of each kind. Like the bridge, it runs from
 * its source, so it must stay self-contained, and the app's own calls behave as before.
 */
export function installPreviewInspector(
  win: typeof window,
  send: (batch: ActivityBatch) => void,
): (on: boolean) => void {
  const limit = 100;
  const maxText = 4096;
  const batchMs = 200;
  const empty = (): ActivityBatch => ({ messages: { entries: [], skipped: 0 }, requests: { entries: [], skipped: 0 } });

  // Not sent yet. Capped, so a chatty app can flood neither its page nor the IDE.
  let waiting = empty();
  let sending = false;
  let scheduled = false;
  const flush = () => {
    const batch = waiting;
    waiting = empty();
    send(batch);
  };
  const added = (list: { entries: unknown[]; skipped: number }) => {
    if (list.entries.length > limit) {
      list.entries.shift();
      list.skipped++;
    }
    if (!sending || scheduled) return;
    scheduled = true;
    win.setTimeout(() => {
      scheduled = false;
      if (sending && (waiting.messages.entries.length || waiting.requests.entries.length)) flush();
    }, batchMs);
  };

  // How many more values the message being written may still open up.
  let left = 0;
  const own = (value: object, key: string) => Object.getOwnPropertyDescriptor(value, key);
  // Of an object only its own data properties: a getter is the app's code and isn't run.
  const show = (value: unknown, parents: unknown[]): string => {
    try {
      if (typeof value === "string") {
        return parents.length ? JSON.stringify(value.length > 200 ? value.slice(0, 200) + "..." : value) : value.slice(0, maxText);
      }
      if (typeof value === "function") return "[function]";
      if (value === null || typeof value !== "object") return String(value);
      if (value instanceof Error) {
        const message = String(value.message);
        const title = String(value.name) + (message ? ": " + message : "");
        const stack = String(value.stack || "");
        if (parents.length || !stack) return title;
        // Only some browsers start the stack with the message.
        return stack.indexOf(message) === -1 ? title + "\n" + stack : stack;
      }
      if (value instanceof Date || value instanceof RegExp || value instanceof URL) return String(value);
      if (win.Element && value instanceof win.Element) return "<" + value.localName + ">";
      if (parents.indexOf(value) !== -1) return "[circular]";
      const list = Array.isArray(value);
      const proto = Object.getPrototypeOf(value);
      const made = proto && own(proto, "constructor")?.value;
      const type = typeof made === "function" ? String(own(made, "name")?.value || "") : "";
      if (value instanceof Map || value instanceof Set) return type + "(" + value.size + ")";
      if (ArrayBuffer.isView(value)) return type + "(" + value.byteLength + " bytes)";
      const name = list || type === "Object" || !type ? "" : type + " ";
      if (left <= 0 || parents.length > 2) return name + (list ? "[...]" : "{...}");
      const path = parents.concat([value]);
      const keys = list
        ? Array.from({ length: Math.min(value.length, 20) }, (_, index) => String(index))
        : Object.keys(value).slice(0, 21);
      const more = list ? value.length > 20 : keys.length > 20;
      const parts = keys.slice(0, 20).map((key) => {
        left--;
        const found = own(value, key);
        const text = !found ? "empty" : "value" in found ? show(found.value, path) : "(getter)";
        return list ? text : key.slice(0, 100) + ": " + text;
      });
      if (more) parts.push("...");
      return name + (list ? "[" : "{") + parts.join(", ") + (list ? "]" : "}");
    } catch {
      return "[unreadable]";
    }
  };
  const write = (args: unknown[]) => {
    let used = 0;
    let text = "";
    if (typeof args[0] === "string" && args.length > 1) {
      used = 1;
      // The console's own placeholders, as React and Vite use them; %c only carries styles.
      text = args[0].slice(0, maxText).replace(/%[sdifoOc]/g, (placeholder) => {
        if (used >= args.length) return placeholder;
        const value = args[used++];
        return placeholder === "%c" ? "" : show(value, []);
      });
    }
    const rest = args.slice(used, used + 20).map((value) => show(value, []));
    if (args.length > used + 20) rest.push("...");
    return (used ? [text] : []).concat(rest).join(" ").slice(0, maxText);
  };

  let writing = false;
  let burstStart = 0;
  let burst = 0;
  const note = (level: ConsoleEntry["level"], args: unknown[]) => {
    // Reading a value can run the app's code (a proxy), which may log again.
    if (writing) return;
    writing = true;
    try {
      const now = Date.now();
      if (now - burstStart > batchMs) {
        burstStart = now;
        burst = 0;
      }
      // A tight loop of logs must not slow the app down: no objects opened up past the limit.
      left = ++burst > limit ? 0 : 200;
      waiting.messages.entries.push({ level, text: write(args) });
      added(waiting.messages);
    } catch {
      // Reporting never gets in the app's way.
    } finally {
      writing = false;
    }
  };
  (["log", "info", "warn", "error", "debug"] as const).forEach((level) => {
    const original: (...args: unknown[]) => void = win.console[level];
    if (typeof original !== "function") return;
    win.console[level] = function (this: unknown, ...args: unknown[]) {
      note(level, args);
      return original.apply(this, args);
    };
  });
  // The browser's console lists these too, though the app never logs them.
  win.addEventListener("error", (event) => {
    if (!/^ResizeObserver loop/.test(event.message)) note("error", event.error ? ["Uncaught", event.error] : [event.message]);
  });
  win.addEventListener("unhandledrejection", (event) => note("error", ["Uncaught (in promise)", event.reason]));

  const secretName = /token|secret|passw|pwd|auth(?!ors?$)|signature|session|credential|jwt|otp|access_?key|api[-_]?key|key$|(?:^|[-_])(?:sig|code|sid|pass)$/i;
  // A long run with letters and digits: a key or a token, or an id that looks like one.
  const looksSecret = (value: string) =>
    (value.match(/[\w.+/=~-]{20,}/g) || []).some((run) => /\d/.test(run) && /[a-z]/i.test(run)) ||
    // A nested address or JSON that names a secret itself.
    (/[=:]/.test(value) && secretName.test(value));
  const cleanUrl = (raw: string) => {
    const url = new URL(raw, win.document.baseURI || win.location.href);
    // data: and blob: addresses are content, not a place.
    if (!/^https?:$/.test(url.protocol)) return url.protocol + "...";
    url.username = "";
    url.password = "";
    url.hash = "";
    Array.from(url.searchParams).forEach(([name, value]) => {
      if (secretName.test(name) || looksSecret(value)) url.searchParams.set(name, "***");
    });
    return url.href.slice(0, 1024);
  };
  const request = (method: unknown, url: unknown, started: number, status: number, outcome: RequestEntry["outcome"]) => {
    try {
      waiting.requests.entries.push({
        method: String(method || "GET").toUpperCase().slice(0, 16),
        url: cleanUrl(String(url)),
        status,
        outcome,
        ms: Math.max(0, Date.now() - started),
      });
      added(waiting.requests);
    } catch {
      // Same as above.
    }
  };

  const fetched = win.fetch;
  if (typeof fetched === "function") {
    win.fetch = function (this: unknown, ...args: Parameters<typeof fetch>) {
      const started = Date.now();
      const answer = fetched.apply(this as typeof globalThis, args);
      const report = (response: Response | null, error?: { name?: unknown } | null) => {
        try {
          const [input, init] = args;
          const from = input && typeof input === "object" && "url" in input ? input : null;
          const outcome = response ? "done" : error?.name === "AbortError" ? "cancelled" : "failed";
          request(init?.method || from?.method, from ? from.url : input, started, response ? response.status : 0, outcome);
        } catch {
          // Same as above.
        }
      };
      // Handed on rather than watched on the side: watching would mark a failure the
      // app never handles as handled, and its "unhandledrejection" would not fire.
      return answer.then(
        (response) => {
          report(response);
          return response;
        },
        (error) => {
          report(null, error);
          throw error;
        },
      );
    };
  }

  const proto = win.XMLHttpRequest?.prototype;
  if (proto) {
    const calls = new WeakMap<XMLHttpRequest, { method: unknown; url: unknown; started: number; cancelled: boolean }>();
    const open = proto.open;
    const start = proto.send;
    proto.open = function (this: XMLHttpRequest, ...args: unknown[]) {
      const result = open.apply(this, args as Parameters<typeof open>);
      calls.set(this, { method: args[0], url: args[1], started: 0, cancelled: false });
      return result;
    };
    proto.send = function (this: XMLHttpRequest, ...args: Parameters<typeof start>) {
      try {
        const call = calls.get(this);
        if (call && !call.started) {
          call.started = Date.now();
          this.addEventListener("abort", () => {
            call.cancelled = true;
          }, { once: true });
          this.addEventListener("loadend", () => {
            // Opened again by the app's own handler: this answer is no longer readable.
            if (calls.get(this) !== call) return;
            calls.delete(this);
            request(call.method, call.url, call.started, this.status, call.cancelled ? "cancelled" : this.status ? "done" : "failed");
          }, { once: true });
        }
      } catch {
        // Same as above.
      }
      return start.apply(this, args);
    };
  }

  return (on) => {
    sending = on;
    // Answers even with nothing to tell, so the IDE knows this page can report.
    if (on) flush();
  };
}
