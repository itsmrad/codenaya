import type { ConvexReactClient } from "convex/react";

import { api } from "../../../convex/_generated/api";
import type { DeviceAlerts } from "./rules";
import { clearStoredAlerts, readStoredAlerts, storeAlerts } from "./stored-alerts";

/** This browser's side of the alerts that arrive while Codenaya is closed (ADR 0021). */

export type AlertSupport = "ok" | "blocked" | "install" | "unsupported";

export function alertSupport(): AlertSupport {
  if ("serviceWorker" in navigator && "PushManager" in window && "Notification" in window) {
    return Notification.permission === "denied" ? "blocked" : "ok";
  }
  // An iPad says it is a Mac, but no Mac has a touch screen.
  const isIos =
    /iPhone|iPad|iPod/.test(navigator.userAgent) ||
    (navigator.userAgent.includes("Macintosh") && navigator.maxTouchPoints > 1);
  return isIos && !window.matchMedia("(display-mode: standalone)").matches ? "install" : "unsupported";
}

const currentSubscription = async () => {
  const registration = await navigator.serviceWorker?.getRegistration();
  return (await registration?.pushManager?.getSubscription()) ?? null;
};

/** This browser's subscription for our key: the one it has, or a new one. */
async function subscribe(publicKey: string) {
  await navigator.serviceWorker.register("/sw.js");
  const { pushManager } = await navigator.serviceWorker.ready;
  const options = { userVisibleOnly: true, applicationServerKey: publicKey };
  try {
    return await pushManager.subscribe(options);
  } catch (error) {
    // The browser refuses a second key, so one made before our keys changed goes first.
    const old = await pushManager.getSubscription();
    if (!old) throw error;
    await old.unsubscribe();
    return await pushManager.subscribe(options);
  }
}

/** The key to subscribe with (null = not set up on this site) and what this browser gets now (null = off). */
export async function loadDeviceAlerts(convex: ConvexReactClient) {
  const subscription = await currentSubscription();
  return await convex.query(api.pushSubscriptions.getDevice, subscription ? { endpoint: subscription.endpoint } : {});
}

/** Needs the browser's permission first. */
export async function saveDeviceAlerts(convex: ConvexReactClient, publicKey: string, alerts: DeviceAlerts) {
  const subscription = await subscribe(publicKey);
  const { keys } = subscription.toJSON();
  await convex.mutation(api.pushSubscriptions.save, {
    endpoint: subscription.endpoint,
    p256dh: keys?.p256dh ?? "",
    auth: keys?.auth ?? "",
    ...alerts,
  });
  storeAlerts(alerts);
}

/** Without a client (signed out) the row stays until the push service reports the next alert as undeliverable. */
export async function stopDeviceAlerts(convex?: ConvexReactClient) {
  const subscription = await currentSubscription();
  await subscription?.unsubscribe();
  clearStoredAlerts();
  // Not waited for: from here on nothing can arrive, with or without the row.
  if (subscription) convex?.mutation(api.pushSubscriptions.remove, { endpoint: subscription.endpoint }).catch(() => {});
}

/** Once per visit: browsers can drop or replace a subscription, and only a signed-in page can tell the server. */
export async function renewDeviceAlerts(convex: ConvexReactClient) {
  const { publicKey } = await loadDeviceAlerts(convex);
  if (!publicKey || alertSupport() !== "ok" || Notification.permission !== "granted") return stopDeviceAlerts(convex);
  // Read last: they may have been changed meanwhile.
  const alerts = readStoredAlerts();
  if (alerts) await saveDeviceAlerts(convex, publicKey, alerts);
}
