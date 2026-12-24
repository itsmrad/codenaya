"use node";

import { v } from "convex/values";

import { encryptPayload, vapidAuthorization } from "../src/lib/push/crypto";
import { alertPayload, isPushEndpoint } from "../src/lib/push/rules";
import { GITHUB_REPO_URL } from "../src/lib/site";
import { internal } from "./_generated/api";
import { internalAction } from "./_generated/server";
import { alertKindValidator, readPushKeys } from "./pushSubscriptions";

/** In Node because the encryption needs ECDH (ADR 0021). Only actions may live here. */

const TIMEOUT_MS = 10_000;

/** Sends one alert to a person's devices. No retries: the push service keeps an accepted message until the device is back. */
export const send = internalAction({
  args: { userId: v.string(), projectId: v.id("projects"), kind: alertKindValidator, expiresAt: v.number() },
  returns: v.null(),
  handler: async (ctx, { userId, projectId, kind, expiresAt }): Promise<null> => {
    const keys = readPushKeys();
    const now = Date.now();
    const ttl = Math.floor((expiresAt - now) / 1000);
    if (!keys || ttl <= 0) return null;

    const payload = JSON.stringify(alertPayload(kind, projectId));
    const devices = await ctx.runQuery(internal.pushSubscriptions.targets, { userId, kind });
    await Promise.all(
      devices.map(async ({ id, endpoint, ...device }) => {
        // Checked when it was saved too; this is the line that makes the request.
        if (!isPushEndpoint(endpoint)) return;
        try {
          const { status, ok } = await fetch(endpoint, {
            method: "POST",
            headers: {
              Authorization: vapidAuthorization(endpoint, { keys, contact: GITHUB_REPO_URL, now }),
              "Content-Encoding": "aes128gcm",
              "Content-Type": "application/octet-stream",
              TTL: String(ttl),
              Urgency: "high",
            },
            body: encryptPayload(payload, device),
            redirect: "manual",
            signal: AbortSignal.timeout(TIMEOUT_MS),
          });
          if (status === 404 || status === 410) await ctx.runMutation(internal.pushSubscriptions.removeDead, { id });
          else if (!ok) console.warn(`[push] ${kind} alert refused with status ${status}`);
        } catch (error) {
          // The name only: a message can hold the address, which is a secret.
          console.warn(`[push] ${kind} alert not sent:`, error instanceof Error ? error.name : "unknown error");
        }
      }),
    );
    return null;
  },
});
