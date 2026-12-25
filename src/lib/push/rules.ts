/** Alerts sent to a person's devices while Codenaya is closed (ADR 0021): what both sides of the wire agree on. */

export const ALERT_KINDS = ["needsYou", "finished", "failed", "waitOver"] as const;
export type AlertKind = (typeof ALERT_KINDS)[number];
/** Which kinds one device wants. */
export type DeviceAlerts = Record<Exclude<AlertKind, "waitOver">, boolean>;
/** The device's choice that covers a kind: a chat's wait that is over goes with the finished runs. */
export const alertChoice = (kind: AlertKind): keyof DeviceAlerts => (kind === "waitOver" ? "finished" : kind);

const MAX_ENDPOINT_LENGTH = 2048;

/**
 * Whether a subscription's address is one of the browser makers' push services.
 * A browser supplies it and our server posts to it, so nothing else may pass.
 * No port or sign-in part fits the pattern.
 */
export function isPushEndpoint(value: string): boolean {
  if (value.length > MAX_ENDPOINT_LENGTH) return false;
  const host = /^https:\/\/([a-z0-9.-]+)\/[\x21-\x7e]+$/.exec(value)?.[1];
  if (!host) return false;
  return (
    host === "fcm.googleapis.com" ||
    [".push.services.mozilla.com", ".push.apple.com", ".notify.windows.com"].some((suffix) => host.endsWith(suffix))
  );
}

/** Unpadded base64url of an uncompressed P-256 point: 65 bytes, the first one 4. */
export const isPublicKey = (value: string) => /^B[A-P][\w-]{85}$/.test(value);
/** Unpadded base64url of 32 bytes. */
export const isPrivateKey = (value: string) => /^[\w-]{43}$/.test(value);
/** Unpadded base64url of 16 bytes. */
export const isAuthSecret = (value: string) => /^[\w-]{22}$/.test(value);

const TEXTS: Record<AlertKind, { title: string; body: string }> = {
  needsYou: { title: "Codenaya needs you", body: "The agent is waiting for your answer." },
  finished: { title: "Your run is finished", body: "Open the project to see the result." },
  failed: { title: "A run has failed", body: "Open the project to see why." },
  waitOver: { title: "Your wait is over", body: "Open the project to see how it went." },
};

/** What `public/sw.js` shows. It passes other companies' servers and lock screens, so never anything from the project. */
export const alertPayload = (kind: AlertKind, projectId: string) => ({
  ...TEXTS[kind],
  path: `/projects/${projectId}`,
  // A repeat replaces the one before it.
  tag: `codenaya-${kind}-${projectId}`,
});
