import { describe, expect, it, vi } from "vitest";

import {
  APPROVAL_TIMEOUT_MS,
  buildArgsPreview,
  digestArgs,
  refusalMessage,
  requestApproval,
  type ApprovalRow,
  type ApprovalTransport,
} from "./approval";

/**
 * The gate must fail closed. A gate that fails open is worse than no gate: it
 * creates the appearance of review while permitting unreviewed mutations against
 * the user's real infrastructure.
 */

/**
 * Fake transport with a virtual clock, so timeout behaviour is tested without
 * waiting 15 real minutes.
 */
function makeTransport(
  options: {
    statuses?: ApprovalStatusScript;
    createThrows?: boolean;
    readThrows?: number;
    missingRow?: boolean;
  } = {},
) {
  let clock = 1_000_000;
  let reads = 0;
  const expired: string[] = [];
  const created: Array<Record<string, unknown>> = [];

  const transport: ApprovalTransport = {
    now: () => clock,
    async sleep(ms) {
      clock += ms;
    },
    async create(request) {
      if (options.createThrows) throw new Error("convex unavailable");
      created.push(request);
      return "approval_1";
    },
    async read() {
      reads += 1;
      if (options.readThrows && reads <= options.readThrows) {
        throw new Error("transient read failure");
      }
      if (options.missingRow) return null;
      const status = options.statuses?.(reads) ?? "pending";
      return { status, expiresAt: clock + APPROVAL_TIMEOUT_MS } as ApprovalRow;
    },
    async expire(id) {
      expired.push(id);
    },
  };

  return {
    transport,
    expired,
    created,
    readCount: () => reads,
    clock: () => clock,
  };
}

type ApprovalStatusScript = (readNumber: number) => ApprovalRow["status"];

const baseRequest = {
  providerId: "supabase",
  projectConnectionId: "link_1",
  displayName: "Supabase",
  toolName: "execute_sql",
  args: { query: "create table users (id serial)" },
  invocationId: "supabase__execute_sql#0123456789abcdef#0",
};

describe("requestApproval", () => {
  it("approves once the user approves", async () => {
    const { transport } = makeTransport({
      statuses: (n) => (n >= 2 ? "approved" : "pending"),
    });

    const decision = await requestApproval({ transport, ...baseRequest });

    expect(decision.approved).toBe(true);
    expect(decision.approvalId).toBe("approval_1");
  });

  it("denies when the user declines", async () => {
    const { transport } = makeTransport({ statuses: () => "denied" });

    const decision = await requestApproval({ transport, ...baseRequest });

    expect(decision.approved).toBe(false);
    expect(decision.reason).toMatch(/declined/);
  });

  it("denies when the row reports expired", async () => {
    const { transport } = makeTransport({ statuses: () => "expired" });

    const decision = await requestApproval({ transport, ...baseRequest });

    expect(decision.approved).toBe(false);
    expect(decision.reason).toMatch(/expired/);
  });

  it("denies and marks expired when nobody answers", async () => {
    const { transport, expired } = makeTransport({ statuses: () => "pending" });

    const decision = await requestApproval({
      transport,
      ...baseRequest,
      timeoutMs: 10_000,
    });

    expect(decision.approved).toBe(false);
    expect(decision.reason).toMatch(/no answer within/);
    // Without this the UI keeps offering an Approve button for a run that has
    // already stopped waiting.
    expect(expired).toEqual(["approval_1"]);
  });

  it("denies when the request cannot be created", async () => {
    // If we cannot ask, we cannot proceed.
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { transport } = makeTransport({ createThrows: true });

    const decision = await requestApproval({ transport, ...baseRequest });

    expect(decision.approved).toBe(false);
    expect(decision.reason).toMatch(/could not be created/);
    expect(decision.approvalId).toBeUndefined();
  });

  it("denies when the row disappears mid-flight", async () => {
    // Deleted rather than answered. Assuming consent here would be the dangerous
    // reading.
    const { transport } = makeTransport({ missingRow: true });

    const decision = await requestApproval({ transport, ...baseRequest });

    expect(decision.approved).toBe(false);
    expect(decision.reason).toMatch(/withdrawn/);
  });

  it("survives transient read failures and still honours a later approval", async () => {
    // A blip talking to Convex must not deny a call the user did approve.
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { transport } = makeTransport({
      readThrows: 2,
      statuses: (n) => (n >= 3 ? "approved" : "pending"),
    });

    const decision = await requestApproval({ transport, ...baseRequest });

    expect(decision.approved).toBe(true);
  });

  it("throws instead of denying when the answer still cannot be read after the deadline", async () => {
    // The user may have approved, and on a replay the call has already run.
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { transport, expired, clock } = makeTransport({ readThrows: 1_000 });
    const start = clock();

    await expect(
      requestApproval({ transport, ...baseRequest, timeoutMs: 10_000 }),
    ).rejects.toThrow("transient read failure");
    expect(clock() - start).toBeGreaterThanOrEqual(10_000);
    expect(expired).toEqual([]);
  });

  it.each([
    ["approved", { approved: true }],
    ["denied", { approved: false, reason: "the user declined" }],
  ] as const)("keeps an %s answer when a read fails on a replay after the deadline", async (status, expected) => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { transport, expired } = makeTransport({ statuses: () => status });
    const memo = new Map<string, unknown>();
    const runner = {
      run: async <T>(id: string, fn: () => Promise<T>) => {
        if (!memo.has(id)) memo.set(id, await fn());
        return memo.get(id) as T;
      },
      sleep: async () => {},
    };
    const ask = () => requestApproval({ transport, ...baseRequest, runner });
    expect(await ask()).toMatchObject(expected);
    expect([...memo.keys()]).toEqual(["approval:create", "approval:polls"]);

    await transport.sleep(APPROVAL_TIMEOUT_MS);
    vi.spyOn(transport, "read").mockRejectedValueOnce(new Error("transient read failure"));

    expect(await ask()).toMatchObject(expected);
    expect(expired).toEqual([]);
  });

  it("stores a redacted argument preview", async () => {
    const { transport, created } = makeTransport({ statuses: () => "approved" });

    await requestApproval({
      transport,
      ...baseRequest,
      args: { token: "sbp_supersecretvalue123456" },
      knownSecrets: ["sbp_supersecretvalue123456"],
    });

    // The row is read by the browser, so it must not become a second unencrypted
    // copy of a credential.
    expect(created[0].argsPreview).not.toContain("sbp_supersecretvalue123456");
    expect(String(created[0].argsPreview)).toContain("[redacted-by-codenaya]");
  });

  it("passes the deadline through so the UI can hide stale prompts", async () => {
    const { transport, created, clock } = makeTransport({
      statuses: () => "approved",
    });

    await requestApproval({ transport, ...baseRequest, timeoutMs: 60_000 });

    // No sleep precedes the first read any more: the row is created, then the
    // status is checked immediately. So the deadline is the creation time plus
    // the timeout, with the clock not yet advanced by a poll interval.
    expect(created[0].expiresAt).toBe(clock() + 60_000);
  });

  it("fixes the deadline once, so replays cannot extend the wait", async () => {
    // The deadline is computed inside the memoized creation step. Were it
    // computed in the calling function's body instead, every replay would push
    // the expiry further out and an unanswered prompt would keep the run alive
    // indefinitely.
    const { transport, created, expired } = makeTransport({
      statuses: () => "pending",
    });

    const runner = {
      run: async <T>(_id: string, fn: () => Promise<T>) => fn(),
      // A durable sleep still advances wall-clock time, so delegate to the
      // transport's clock-advancing sleep.
      sleep: async (_id: string, ms: number) => {
        await transport.sleep(ms);
      },
    };

    await requestApproval({
      transport,
      ...baseRequest,
      timeoutMs: 10_000,
      runner,
    });

    // One row, one deadline — and the wait actually lapsed rather than running on.
    expect(created).toHaveLength(1);
    expect(expired).toEqual(["approval_1"]);
  });

  it.each([
    ["answered after 12 polls", 12],
    ["never answered", Infinity],
  ])("reports the same number of sleeps on every replay when %s", async (_name, pendingReads) => {
    const { transport } = makeTransport({ statuses: (read) => (read <= pendingReads ? "pending" : "approved") });
    const memo = new Map<string, unknown>();
    let slept = 0;
    let made = 0;
    const runner = {
      run: async <T>(id: string, fn: () => Promise<T>) => {
        if (!memo.has(id)) memo.set(id, await fn());
        return memo.get(id) as T;
      },
      sleep: async (id: string, ms: number) => {
        made += 1;
        if (memo.has(id)) return;
        memo.set(id, null);
        slept += 1;
        await transport.sleep(ms);
      },
    };
    const counts: number[] = [];
    for (let replay = 0; replay < 3; replay += 1) {
      made = 0;
      const { skippedSleeps } = await requestApproval({ transport, ...baseRequest, runner });
      counts.push(made + (skippedSleeps ?? NaN));
      // From here on the answer is there before the first sleep.
      pendingReads = 0;
    }
    expect(slept).toBeGreaterThan(10);
    expect(counts).toEqual([slept, slept, slept]);
  });
});

describe("buildArgsPreview", () => {
  it("pretty-prints for readability", () => {
    const preview = buildArgsPreview({ query: "select 1", limit: 10 });
    expect(preview).toContain('"query"');
    expect(preview).toContain("\n");
  });

  it("redacts known secrets and token shapes", () => {
    const preview = buildArgsPreview(
      { key: "my-service-role-key-value", other: "AKIAIOSFODNN7EXAMPLE" },
      ["my-service-role-key-value"],
    );

    expect(preview).not.toContain("my-service-role-key-value");
    expect(preview).not.toContain("AKIAIOSFODNN7EXAMPLE");
  });

  it("truncates a very large payload", () => {
    const preview = buildArgsPreview({ sql: "x".repeat(10_000) });
    expect(preview.length).toBeLessThan(2_300);
    expect(preview).toMatch(/truncated/);
  });

  it("does not throw on circular arguments", () => {
    // Failing here would deny a legitimate call.
    const args: Record<string, unknown> = { a: 1 };
    args.self = args;

    expect(() => buildArgsPreview(args)).not.toThrow();
  });

  it("handles empty arguments", () => {
    expect(buildArgsPreview({})).toBe("{}");
  });
});

describe("digestArgs", () => {
  it("is deterministic", () => {
    const args = { query: "select 1" };
    expect(digestArgs(args)).toBe(digestArgs(args));
  });

  it("differs for different arguments", () => {
    expect(digestArgs({ q: "a" })).not.toBe(digestArgs({ q: "b" }));
  });

  it("never contains the argument values", () => {
    // The audit log records that a call happened, not what was in it.
    const digest = digestArgs({ secret: "AKIAIOSFODNN7EXAMPLE" });
    expect(digest).not.toContain("AKIA");
    expect(digest).toMatch(/^[0-9a-f]{16}$/);
  });

  it("does not throw on circular arguments", () => {
    const args: Record<string, unknown> = {};
    args.self = args;
    expect(() => digestArgs(args)).not.toThrow();
  });
});

describe("refusalMessage", () => {
  it("tells the model not to retry", () => {
    // Without this, models routinely read a refusal as a transient error and
    // immediately call the tool again.
    const message = refusalMessage("Supabase", "execute_sql", "the user declined");

    expect(message).toMatch(/Do NOT retry/);
    expect(message).toContain("execute_sql");
    expect(message).toContain("Supabase");
    expect(message).toContain("the user declined");
  });

  it("directs the model to explain and ask", () => {
    const message = refusalMessage("Neon", "delete_branch", "it expired");
    expect(message).toMatch(/ask how/i);
  });
});
