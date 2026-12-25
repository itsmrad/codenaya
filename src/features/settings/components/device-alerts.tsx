"use client";

import { useEffect, useState } from "react";
import { useConvex } from "convex/react";
import { toast } from "sonner";

import { Switch } from "@/components/ui/switch";
import { useBuildSignalPreferences } from "@/hooks/use-build-signals";
import { alertSupport, loadDeviceAlerts, saveDeviceAlerts, stopDeviceAlerts, type AlertSupport } from "@/lib/push/device";
import type { DeviceAlerts as Alerts } from "@/lib/push/rules";

import { SETTINGS_SWITCH, SettingsRow, SettingsRows, SettingsSection } from "./settings-section";

const DESCRIPTIONS: Record<AlertSupport, string> = {
  ok: "Off until you turn them on. Your browser asks for permission first. While they are on, they replace the browser notification above.",
  blocked:
    "Notifications from Codenaya are blocked. Allow them for this site in your browser's settings, then come back to this page.",
  install:
    "On an iPhone or iPad, alerts work only from the Home Screen. Open the Share menu, choose Add to Home Screen, then open Codenaya from there and turn them on.",
  unsupported:
    "This browser can't show alerts while Codenaya is closed. Try a current version of Chrome, Edge, Firefox or Safari, outside a private window.",
};

const KINDS: { kind: keyof Alerts; label: string; description: string }[] = [
  { kind: "needsYou", label: "Needs you", description: "The agent waits for your approval or answer." },
  { kind: "finished", label: "Finished", description: "A run is done, or a wait you asked for is over." },
  { kind: "failed", label: "Failed", description: "A run ended with an error." },
];

/** Alerts that also arrive while no tab is open. Absent when this site has no keys to send them with. */
export const DeviceAlerts = () => {
  const convex = useConvex();
  // Not used, but it renders this again when the person comes back from the browser's settings.
  useBuildSignalPreferences();
  const [publicKey, setPublicKey] = useState<string | null>(null);
  const [alerts, setAlerts] = useState<Alerts | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let left = false;
    loadDeviceAlerts(convex).then(
      (device) => {
        if (left) return;
        setPublicKey(device.publicKey);
        setAlerts(device.alerts);
      },
      // Such as a server without this feature yet: the section stays away.
      () => {},
    );
    return () => {
      left = true;
    };
  }, [convex]);

  // Never on the server, so the browser can be asked while rendering.
  if (!publicKey) return null;
  const support = alertSupport();
  const on = support === "ok" ? alerts : null;

  const change = async (next: Alerts | null) => {
    // Ignored and not disabled, which would take the keyboard focus away.
    if (saving) return;
    setSaving(true);
    try {
      if (!next) {
        await stopDeviceAlerts(convex);
      } else {
        if ((await Notification.requestPermission()) !== "granted") return;
        await saveDeviceAlerts(convex, publicKey, next);
      }
      setAlerts(next);
    } catch {
      toast.error("Couldn't change the alerts on this device. Check your connection and try again.");
      // Turning on got halfway: leave nothing behind.
      if (next && !on) await stopDeviceAlerts(convex).catch(() => {});
    } finally {
      setSaving(false);
    }
  };

  return (
    <SettingsSection
      title="Alerts when Codenaya is closed"
      description="A message on this device about your runs and bots, also when no tab is open. It never says anything about the project."
    >
      <div aria-busy={saving}>
        <SettingsRows>
          <SettingsRow
            label="Alerts on this device"
            htmlFor="device-alerts-switch"
            help={<p id="device-alerts-description">{DESCRIPTIONS[support]}</p>}
          >
            <Switch
              id="device-alerts-switch"
              aria-describedby="device-alerts-description"
              checked={on !== null}
              disabled={support !== "ok"}
              onCheckedChange={(checked) => change(checked ? { needsYou: true, finished: true, failed: true } : null)}
              className={SETTINGS_SWITCH}
            />
          </SettingsRow>
          {on &&
            KINDS.map(({ kind, label, description }) => (
              <SettingsRow
                key={kind}
                label={label}
                htmlFor={`device-alerts-${kind}`}
                help={<p id={`device-alerts-${kind}-description`}>{description}</p>}
              >
                <Switch
                  id={`device-alerts-${kind}`}
                  aria-describedby={`device-alerts-${kind}-description`}
                  checked={on[kind]}
                  onCheckedChange={(checked) => change({ ...on, [kind]: checked })}
                  className={SETTINGS_SWITCH}
                />
              </SettingsRow>
            ))}
        </SettingsRows>
      </div>
    </SettingsSection>
  );
};
