import type { DeviceAlerts } from "./rules";

const KEY = "codenaya:device-alerts";

/** Which alerts this browser gets while Codenaya is closed, or null when they are off. A copy of its row on the server. */
export const readStoredAlerts = (): DeviceAlerts | null => {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? "null") as DeviceAlerts | null;
  } catch {
    return null;
  }
};

/** Throws when the browser keeps no storage: alerts could not be turned off at sign-out then. */
export const storeAlerts = (alerts: DeviceAlerts) => localStorage.setItem(KEY, JSON.stringify(alerts));

export const clearStoredAlerts = () => localStorage.removeItem(KEY);
