/**
 * Runs the real `processMessage` function (or `fn`, such as the swarm worker,
 * with canned `step.invoke` results) under Inngest's execution engine,
 * replayed the way the platform does it (see step-isolation.test.ts for the
 * rationale). Test files mock Convex with `vi.mock` before importing this.
 */

import type { InngestFunction, Middleware } from "inngest";
import { StepMode } from "inngest/types";

import { inngest } from "@/inngest/client";

import { READING_SYSTEM_PROMPT } from "../reading";
import { processMessage } from "./process-message";

// No event leaves a test. One that looks at them spies on it.
inngest.send = async () => ({ ids: [] });

export const text = (content: string) => ({
  choices: [{ message: { role: "assistant", content }, finish_reason: "stop" }],
});

export const toolCall = (name: string, args: Record<string, unknown> = {}) => ({
  choices: [
    {
      message: {
        role: "assistant",
        content: null,
        tool_calls: [
          { id: `call_${name}`, type: "function", function: { name, arguments: JSON.stringify(args) } },
        ],
      },
      finish_reason: "tool_calls",
    },
  ],
});

/** One inference result: memoized data, or a failed AI gateway step. */
export type Inference = { data: unknown } | { error: unknown };

/** The small model's call that reads the request before a first build. */
const READING_START = JSON.stringify(READING_SYSTEM_PROMPT).slice(1, 80);
const isReading = (body: unknown) => (JSON.stringify(body) ?? "").includes(READING_START);

export interface Outcome {
  /** The request bodies of the reading before a first build, which count in none of the lists below. */
  readings: unknown[];
  finalType: string;
  /** Every persisted step result (what Inngest stores). */
  stepState: Record<string, unknown>;
  /** URLs the AI gateway was asked to call. */
  inferenceUrls: string[];
  /** The headers given with them, without the key's (Inngest adds it). */
  inferenceHeaders: Array<Record<string, string>>;
  /** The request bodies sent with them. */
  inferenceBodies: unknown[];
  /** Which function invocation found each one: equal means requested together. */
  inferenceRequests: number[];
  /** What the function returned. */
  data?: unknown;
  /** Whether Inngest would retry a run that threw. */
  retriable?: unknown;
  /** The options of each `step.invoke`, in order. */
  invocations: unknown[];
}

export async function drive(
  model: Record<string, unknown>,
  inferences: Inference[],
  message = "List my files",
  /** More event fields, such as `mode`. */
  extra: Record<string, unknown> = {},
  /** `cancelWhen`: stop between steps once it holds, like `cancelOn` (finalType "cancelled"). */
  { reading = { error: { name: "Error", message: "No reading in this test" } }, cancelWhen, onSleep, fn = processMessage, eventName, invokeResults = [], initialStepState = {}, attempt = 0, waits }: {
    /** The answer to the reading before a first build. It fails unless given, and the run goes on without one. */
    reading?: Inference;
    /** Allows durable sleeps, which end at once; called for each with its length as Inngest gets it. */
    onSleep?: (length: string) => void;
    /** Which try of the function this is, of Inngest's default 4; retry a failed one from its `stepState`. */
    attempt?: number;
    initialStepState?: Record<string, unknown>;
    cancelWhen?: () => boolean;
    fn?: InngestFunction.Any;
    /** The triggering event's name, for an `fn` not triggered by `agent-task/run`. */
    eventName?: string;
    /** Each `step.invoke`'s result in order; an Error fails that invoke. */
    invokeResults?: unknown[];
    /**
     * Allows `step.waitForEvent`. `sent` is the test's list of events, which it goes on filling: one from
     * after the wait began ends it. With none yet, `idle` lets something happen; if nothing does, the wait times out.
     */
    waits?: { sent: Array<{ name: string; data: Record<string, unknown> }>; idle: () => Promise<void> };
  } = {},
): Promise<Outcome> {
  const event = {
    name: eventName ?? (fn === processMessage ? "message/sent" : "agent-task/run"),
    data: {
      messageId: "m1",
      conversationId: "c1",
      projectId: "p1",
      message,
      model,
      ...extra,
    },
  };
  const stepState: Record<string, unknown> = { ...initialStepState };
  const order: string[] = Object.keys(initialStepState);
  const readings: unknown[] = [];
  const inferenceUrls: string[] = [];
  const inferenceHeaders: Outcome["inferenceHeaders"] = [];
  const inferenceBodies: unknown[] = [];
  const inferenceRequests: number[] = [];
  const assigned = new Map<string, number>();
  /** Each wait, with how many events had been sent when it began. */
  const waiting = new Map<string, number>();
  let invoked = 0;
  const invocations: unknown[] = [];
  const outcome = (finalType: string): Outcome => ({
    finalType,
    stepState,
    readings,
    inferenceUrls,
    inferenceHeaders,
    inferenceBodies,
    inferenceRequests,
    invocations,
  });

  for (let request = 0, requestedRunStep: string | undefined; request < 600; request += 1) {
    if (cancelWhen?.()) {
      return outcome("cancelled");
    }
    const execution = (
      fn as unknown as {
        createExecution: (o: { partialOptions: Record<string, unknown> }) => {
          start: () => Promise<Record<string, unknown>>;
        };
      }
    ).createExecution({
      partialOptions: {
        client: inngest,
        runId: "run-under-test",
        stepMode: StepMode.Async,
        data: { event, events: [event], runId: "run-under-test", attempt, maxAttempts: 4 },
        stepState: { ...stepState },
        stepCompletionOrder: [...order],
        requestedRunStep,
        reqArgs: [],
        headers: {},
        // As Inngest's request handler does: the client's middleware, then the function's own.
        middlewareInstances: [
          ...inngest.middleware,
          ...((fn as unknown as { opts: { middleware?: Middleware.Class[] } }).opts.middleware ?? []),
        ].map((Cls) => new Cls({ client: inngest })),
      },
    });

    const result = (await execution.start()) as {
      type: string;
      data?: unknown;
      retriable?: unknown;
      step?: { id: string; data?: unknown; error?: unknown };
      steps?: Array<{ id: string; op?: string; name?: string; opts?: { url?: string; body?: unknown } }>;
    };

    requestedRunStep = undefined;

    if (result.type === "step-ran" && result.step) {
      const { id, data, error } = result.step;
      stepState[id] = { id, ...(error ? { error } : { data }) };
      order.push(id);
      continue;
    }

    if (result.type === "steps-found" && result.steps) {
      const read = result.steps.find((found) => found.op === "AIGateway" && isReading(found.opts?.body));
      if (read) {
        readings.push(read.opts?.body);
        stepState[read.id] = { id: read.id, ...reading };
        order.push(read.id);
        continue;
      }
      const gateways = result.steps.filter((found) => found.op === "AIGateway");
      for (const found of gateways) {
        if (assigned.has(found.id)) continue;
        assigned.set(found.id, inferenceRequests.length);
        // Serialized, as Inngest gets them.
        const { url = "", headers = {} } = JSON.parse(JSON.stringify(found.opts ?? {}));
        inferenceUrls.push(url);
        inferenceHeaders.push(headers);
        inferenceBodies.push(found.opts?.body);
        inferenceRequests.push(request);
      }
      const waitOps = waits ? result.steps.filter((found) => found.op === "WaitForEvent") : [];
      for (const { id } of waitOps) if (!waiting.has(id)) waiting.set(id, waits!.sent.length);
      // Parallel step.run calls come back planned; like the platform, ask for
      // one at a time.
      const planned = result.steps.find((found) => found.op === "StepPlanned");
      if (planned) {
        requestedRunStep = planned.id;
        continue;
      }
      const invokes = result.steps.filter((found) => found.op === "InvokeFunction");
      for (const found of invokes) {
        if (invoked >= invokeResults.length) throw new Error("No canned InvokeFunction result");
        const canned = invokeResults[invoked++];
        invocations.push(found.opts);
        stepState[found.id] = canned instanceof Error
          ? { id: found.id, error: { name: canned.name, message: canned.message } }
          : { id: found.id, data: canned };
        order.push(found.id);
      }
      if (invokes.length) continue;
      for (const found of waitOps) {
        const next = () => waits!.sent.slice(waiting.get(found.id)).find(({ name, data }) =>
          name === found.name && data.messageId === event.data.messageId);
        if (!next()) await waits!.idle();
        stepState[found.id] = { id: found.id, data: next() ?? null };
        order.push(found.id);
      }
      if (waitOps.length) continue;
      const sleeps = onSleep ? result.steps.filter((found) => found.op === "Sleep") : [];
      for (const found of sleeps) {
        onSleep?.(found.name ?? "");
        stepState[found.id] = { id: found.id, data: null };
        order.push(found.id);
      }
      if (sleeps.length) continue;
      const unexpected = result.steps.find((found) => found.op !== "AIGateway");
      if (unexpected) throw new Error(`Unexpected op ${unexpected.op}`);

      const inferenceOf = (id: string) =>
        inferences[Math.min(assigned.get(id)!, inferences.length - 1)];
      for (const found of gateways) {
        const inference = inferenceOf(found.id);
        stepState[found.id] = {
          id: found.id,
          ...("data" in inference ? { data: inference.data } : { error: inference.error }),
        };
        order.push(found.id);
      }
      continue;
    }

    return { ...outcome(result.type), data: result.data, retriable: result.retriable };
  }
  throw new Error("Function did not settle");
}
