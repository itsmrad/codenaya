import { convex } from "@/lib/convex-client";
import { errorLabel, getAppError } from "@/lib/convex-error";

import { api } from "../../../../convex/_generated/api";
import type { Doc, Id } from "../../../../convex/_generated/dataModel";
import { getOwnedConnection, openReadyConnection } from "./connected-accounts";
import { areUserAccountsEnabled } from "./provider/config";
import { type ConnectedProvider, SandboxImageNotFoundError, SandboxKeyRejectedError, SandboxTemplateNotReadyError } from "./provider/types";
import { failureCode } from "./template-build";

/**
 * Starting a preview on the account its owner chose (ADR 0015, "Accounts"). A failure here is
 * told to the user and never answered with a sandbox on our account.
 */

/** Every reason a start on a user's account can fail, in our words: E2B's text could echo the key. */
const FAILURES = {
  key_rejected: "E2B rejected your API key. It may have been revoked.",
  // A 403: E2B gives the same answer for a template that the account may not use.
  account_refused: "E2B refused this on your account. Check the account's billing and limits, and that it still has the Codenaya template.",
  rate_limited: "Your E2B account is at its limit.",
  template_not_built: "Your E2B account isn't set up yet. Build the Codenaya template on it first.",
  template_building: "Your E2B account is still being set up.",
  template_failed: "We couldn't build the Codenaya template on your E2B account.",
  template_missing: "The Codenaya template is missing from your E2B account.",
  provider_unreachable: "E2B didn't respond. Nothing was moved.",
  account_removed: "This project's sandbox account was removed.",
  key_changed: "Your E2B account's key was changed while the preview was starting. Start the preview again.",
  cannot_open: "We couldn't open your E2B account with the saved key. The problem is on our side.",
  internal: "We couldn't start the preview on your sandbox account. Try again.",
} as const;
export type AccountFailureReason = keyof typeof FAILURES;

/** A start refused before E2B was asked, or stopped because the connection changed under it. */
export class SandboxAccountError extends Error {
  name = "SandboxAccountError";
  constructor(readonly reason: AccountFailureReason) {
    super(FAILURES[reason]);
  }
}

type Connection = Doc<"sandboxConnections">;
interface Caller {
  userId: string;
  projectId?: Id<"projects">;
}
export interface ChosenAccount {
  provider: ConnectedProvider;
  /** As it was opened. */
  row: Connection;
}

const requireInternalKey = () => {
  const internalKey = process.env.CODENAYA_CONVEX_INTERNAL_KEY;
  if (!internalKey) throw new SandboxAccountError("cannot_open");
  return internalKey;
};

const notReadyReason = ({ templateBuild: build }: Connection): AccountFailureReason => {
  // After a key change the new account may never have had one.
  if (!build || build.errorCode === "key_changed") return "template_not_built";
  if (build.state === "building") return "template_building";
  return build.errorCode === "template_missing" ? "template_missing" : "template_failed";
};

/**
 * The user's account that a new sandbox goes to: the project's setting, then its owner's default.
 * Null means ours, which only `resolve` can say; anything that goes wrong is thrown.
 */
export async function openChosenAccount({ userId, projectId }: Caller): Promise<ChosenAccount | null> {
  if (!areUserAccountsEnabled()) return null;
  const choice = await convex.query(api.sandboxConnections.resolve, { internalKey: requireInternalKey(), userId, projectId });
  if (choice.kind === "platform") return null;
  const row = choice.kind === "connection" ? await getOwnedConnection({ provider: choice.provider, account: choice.connectionId }, userId) : null;
  if (!row) throw new SandboxAccountError("account_removed");
  if (row.status !== "active") throw new SandboxAccountError("key_rejected");
  try {
    return { row, provider: await openReadyConnection(row) };
  } catch (error) {
    throw error instanceof SandboxTemplateNotReadyError ? new SandboxAccountError(notReadyReason(row)) : error;
  }
}

/**
 * Reads the connection again after a create. Removing it, or replacing its key, stops only what runs
 * at that moment, so a sandbox that lands later is the start's own to kill. Throws only
 * `SandboxAccountError`, also when it can't tell.
 */
export async function assertStillConnected({ row }: ChosenAccount) {
  const { _id: connectionId, userId, provider } = row;
  try {
    const now = await getOwnedConnection({ provider, account: connectionId }, userId);
    if (!now) throw new SandboxAccountError("account_removed");
    if (now.secretRef !== row.secretRef) throw new SandboxAccountError("key_changed");
    await convex.mutation(api.sandboxConnections.markUsed, { internalKey: requireInternalKey(), userId, connectionId });
  } catch (error) {
    if (error instanceof SandboxAccountError) throw error;
    console.warn("[chosen-account] Could not read a connection again after a start", connectionId, errorLabel(error));
    throw new SandboxAccountError(getAppError(error)?.code === "NOT_FOUND" ? "account_removed" : "internal");
  }
}

const reasonFor = (error: unknown): AccountFailureReason => {
  if (error instanceof SandboxAccountError) return error.reason;
  const code = failureCode(error);
  if (code === "account_blocked") return "account_refused";
  return code in FAILURES ? (code as AccountFailureReason) : "internal";
};

/**
 * What the user is told about a failure on their account, logged by name only. With the connection it
 * was opened from, what E2B said about its key or its template is recorded there. Never throws.
 */
export async function describeAccountFailure(error: unknown, chosen?: ChosenAccount | null) {
  const reason = reasonFor(error);
  console.warn("[chosen-account] A preview failed on a connected account", chosen?.row._id, reason, errorLabel(error));
  if (chosen) {
    const { _id: connectionId, userId, secretRef, template } = chosen.row;
    try {
      const connection = { internalKey: requireInternalKey(), userId, connectionId };
      if (error instanceof SandboxKeyRejectedError) {
        await convex.mutation(api.sandboxConnections.markTested, { ...connection, secretRef, status: "invalid", errorCode: reason });
      }
      if (error instanceof SandboxImageNotFoundError && template) {
        await convex.mutation(api.sandboxConnections.clearTemplate, { ...connection, buildId: template.buildId });
      }
    } catch (failure) {
      console.warn("[chosen-account] Could not record a connection's failure", connectionId, errorLabel(failure));
    }
  }
  return { error: FAILURES[reason], code: "account" as const, reason };
}
