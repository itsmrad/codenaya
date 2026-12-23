import { httpAction } from "./_generated/server";

const MAX_SECONDS = 780;
const TICK_MS = 10_000;
const TOKEN_HEADER = "x-relay-probe-token";

const notFound = () => new Response(null, { status: 404 });

function tokensEqual(given: string, expected: string): boolean {
  if (given.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < given.length; i++) {
    diff |= given.charCodeAt(i) ^ expected.charCodeAt(i);
  }
  return diff === 0;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function parseSeconds(raw: string | null): number | null {
  if (raw === null || raw === "") return 1;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) return null;
  return Math.min(Math.floor(n), MAX_SECONDS);
}

/**
 * Throwaway hosted-duration probe. No DB, no outbound calls.
 * At most 2 requests open at once is enforced by the client script: an
 * in-memory counter is not shared between Convex isolates.
 * shortcut: no server-side concurrency cap, client keeps at most 2 in flight.
 */
export const relayProbe = httpAction(async (_ctx, request) => {
  const expected = process.env.RELAY_PROBE_TOKEN;
  const given = request.headers.get(TOKEN_HEADER) ?? "";
  if (!expected || !tokensEqual(given, expected)) return notFound();

  const url = new URL(request.url);
  const seconds = parseSeconds(url.searchParams.get("seconds"));
  const mode = url.searchParams.get("mode") ?? "stream";
  if (seconds === null || (mode !== "stream" && mode !== "silent")) {
    return new Response(null, { status: 400 });
  }

  const probeId = crypto.randomUUID();
  const started = Date.now();
  let callerGone = false;
  const markGone = () => {
    if (callerGone) return;
    callerGone = true;
    console.log(`relay-probe ${probeId} caller gone`);
  };
  request.signal.addEventListener("abort", markGone);

  console.log(`relay-probe ${probeId} start`);

  const runUntilDone = async (onTick?: () => void) => {
    let nextMinute = 1;
    let nextTick = started;
    const end = started + seconds * 1000;
    while (Date.now() < end) {
      const now = Date.now();
      if (now >= started + nextMinute * 60_000) {
        console.log(`relay-probe ${probeId} minute ${nextMinute}`);
        nextMinute += 1;
      }
      if (onTick && now >= nextTick) {
        onTick();
        nextTick += TICK_MS;
      }
      const untilMinute = started + nextMinute * 60_000 - Date.now();
      const untilTick = onTick ? nextTick - Date.now() : TICK_MS;
      const untilEnd = end - Date.now();
      const wait = Math.max(1, Math.min(untilEnd, untilMinute, untilTick, 1000));
      await sleep(wait);
    }
    while (started + nextMinute * 60_000 <= Date.now() && nextMinute * 60 <= seconds) {
      console.log(`relay-probe ${probeId} minute ${nextMinute}`);
      nextMinute += 1;
    }
  };

  if (mode === "silent") {
    await runUntilDone();
    console.log(`relay-probe ${probeId} finished`);
    return Response.json({ ok: true, probeId, seconds, mode });
  }

  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (chunk: string) => {
        try {
          controller.enqueue(encoder.encode(chunk));
        } catch {
          markGone();
        }
      };
      await runUntilDone(() => send(".\n"));
      send(JSON.stringify({ ok: true, probeId, seconds, mode }) + "\n");
      console.log(`relay-probe ${probeId} finished`);
      try {
        controller.close();
      } catch {
        markGone();
      }
    },
    cancel() {
      markGone();
    },
  });

  return new Response(stream, {
    status: 200,
    headers: {
      "content-type": "text/plain; charset=utf-8",
      "cache-control": "no-store",
    },
  });
});
