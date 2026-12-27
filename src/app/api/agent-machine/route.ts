import type { ChosenAccount } from "@/features/sandbox-preview/server/chosen-account";
import { SandboxAccountError, describeAccountFailure } from "@/features/sandbox-preview/server/chosen-account";
import { machineRequest } from "@/features/agent-machine/machine-request";
import { isAgentMachinesEnabled } from "@/features/agent-machine/server/config";
import { MachineBusyError, closeMachine, deleteMachine, openMachine, signOut } from "@/features/agent-machine/server/machines";
import { requireUserId } from "@/features/auth/server/require-user-id";
import { requireOwnedProject } from "@/features/projects/server/require-owned-project";
import { errorLabel, getAppError } from "@/lib/convex-error";
import { AGENT_MACHINE_OPEN_RATE_LIMIT, AGENT_MACHINE_RATE_LIMIT, checkRateLimit } from "@/lib/rate-limit";
import { isJson, isSameOrigin } from "@/lib/request-guards";

/** A first start installs Claude Code: up to 60 s for the sandbox, 90 s for the setup, and the terminal. */
export const maxDuration = 200;

const answer = (body: object, status = 200, headers?: HeadersInit) =>
  // An `open` holds a ticket.
  Response.json(body, { status, headers: { ...headers, "Cache-Control": "no-store" } });

/** Fixed text: a provider's own error can quote a command or a key. */
const failure = async (error: unknown, chosen: ChosenAccount | null) => {
  const code = getAppError(error)?.code;
  if (code === "LIMIT_EXCEEDED") return answer({ error: "You have as many machines as you can. Delete one first." }, 409);
  if (code === "CONFLICT" || error instanceof MachineBusyError) {
    return answer({ error: "This project's machine is being made or deleted. Try again in a few minutes." }, 409);
  }
  // Their own account, so its owner has to know what is wrong there.
  if (chosen || error instanceof SandboxAccountError) {
    const { error: text, reason } = await describeAccountFailure(error, chosen);
    // These two speak of a preview.
    if (reason !== "internal" && reason !== "key_changed") return answer({ error: text }, 502);
  }
  return answer({ error: "Something went wrong with the machine. Try again." }, 502);
};

/**
 * POST /api/agent-machine
 *
 * Opens, closes, signs out or deletes the caller's machine for one project (ADR 0026). What the user
 * types in its terminal never comes here: `open` answers with an address and a ticket, and the
 * browser connects to the machine itself.
 */
export async function POST(request: Request) {
  const { userId, unauthorized } = await requireUserId();
  if (unauthorized) return unauthorized;
  if (!isSameOrigin(request)) return answer({ error: "Cross-site request refused" }, 403);
  const { success, data: body } = machineRequest.safeParse(isJson(request) ? await request.json().catch(() => null) : null);
  if (!success) return answer({ error: "Invalid request" }, 400);
  // Only what makes or wakes one for use: a user must always be able to end a sign-in.
  if (body.action === "open" && !isAgentMachinesEnabled()) return answer({ error: "Agent machines aren't available." }, 403);

  const { allowed, retryAfterSeconds } = checkRateLimit(userId, body.action === "open" ? AGENT_MACHINE_OPEN_RATE_LIMIT : AGENT_MACHINE_RATE_LIMIT);
  if (!allowed) return answer({ error: "Too many requests. Try again later." }, 429, { "Retry-After": String(retryAfterSeconds) });

  const internalKey = process.env.CODENAYA_CONVEX_INTERNAL_KEY;
  if (!internalKey) {
    console.error("[agent-machine] CODENAYA_CONVEX_INTERNAL_KEY is not set");
    return answer({ error: "Something went wrong. Try again." }, 500);
  }

  let chosen: ChosenAccount | null = null;
  try {
    const { found, notFound } = await requireOwnedProject({ internalKey, userId, projectId: body.projectId });
    if (notFound) return notFound;
    const caller = { internalKey, userId, projectId: found._id };
    switch (body.action) {
      case "open":
        return answer(await openMachine(
          caller,
          { origin: request.headers.get("origin") ?? new URL(request.url).origin, command: body.command },
          (account) => { chosen = account; },
        ));
      case "close":
        return answer(await closeMachine(caller));
      case "sign-out":
        await signOut(caller);
        return answer({});
      case "delete":
        return answer({ deleted: await deleteMachine(caller) });
    }
  } catch (error) {
    console.warn("[agent-machine] request failed", body.action, errorLabel(error));
    return failure(error, chosen);
  }
}
