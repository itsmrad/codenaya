"use client";

import { useSyncExternalStore } from "react";
import { useTheme } from "next-themes";

import { RadioGroup } from "@/components/ui/radio-group";
import { Switch } from "@/components/ui/switch";
import { useBuildSignalPreferences } from "@/hooks/use-build-signals";
import { cn } from "@/lib/utils";

import { PictureChoice } from "./picture-choice";
import { SettingsRow, SettingsRows, SettingsSection } from "./settings-section";

const THEMES = [
  { value: "system", label: "System", hours: ["day", "night"] },
  { value: "light", label: "Light", hours: ["day"] },
  { value: "dark", label: "Dark", hours: ["night"] },
] as const;

/** An edge of 3:1 by day when off, and 44 px to touch. */
const SWITCH =
  "relative after:absolute after:-inset-x-1.5 after:-inset-y-3.5 data-[state=unchecked]:bg-foreground/50 dark:data-[state=unchecked]:bg-foreground/20";

const subscribe = () => () => {};

export const AppearanceSettings = () => {
  const { theme, setTheme } = useTheme();
  // The stored theme is only known in the browser; render no selection on the
  // server so hydration matches.
  const mounted = useSyncExternalStore(subscribe, () => true, () => false);

  const {
    soundEnabled,
    notifEnabled,
    permission,
    toggleSound,
    toggleNotif,
  } = useBuildSignalPreferences();

  return (
    <>
      <SettingsSection title="Theme" description="System follows your device's light or dark setting.">
        <RadioGroup
          aria-label="Theme"
          value={mounted ? theme : ""}
          onValueChange={setTheme}
          className="grid-cols-3 gap-x-3 sm:gap-x-6"
        >
          {THEMES.map(({ value, label, hours }) => (
            <PictureChoice key={value} id={`theme-${value}`} value={value} label={label}>
              {hours.map((hour, index) => (
                // A piece of the landing page's drawing, dot for dot, with the sun in the middle:
                // System's second half has the moon in its place.
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  key={hour}
                  src={`/landing/theme-${hour}.webp`}
                  alt=""
                  className={cn(
                    "absolute inset-0 size-full object-cover sm:object-none sm:[image-rendering:pixelated]",
                    index === 1 && "[clip-path:inset(0_0_0_50%)]",
                  )}
                />
              ))}
            </PictureChoice>
          ))}
        </RadioGroup>
      </SettingsSection>

      <SettingsSection
        title="Build notifications"
        description="Signals when an agent build or run finishes while you are in another tab."
      >
        <SettingsRows>
          <SettingsRow
            label="Completion sound"
            htmlFor="build-sound-switch"
            help="Plays a quiet chime when a build finishes while the tab is hidden."
          >
            <Switch
              id="build-sound-switch"
              checked={mounted ? soundEnabled : false}
              onCheckedChange={toggleSound}
              aria-label="Completion sound"
              className={SWITCH}
            />
          </SettingsRow>
          <SettingsRow
            label="Browser notification"
            htmlFor="build-notif-switch"
            help={permission === "denied"
              ? "Notifications are blocked in your browser settings."
              : permission === "unsupported"
                ? "This browser doesn't support notifications."
                : "Tells you when a build finishes or a tool waits for your approval, while the tab is hidden."}
          >
            <Switch
              id="build-notif-switch"
              checked={mounted ? notifEnabled : false}
              disabled={permission === "denied" || permission === "unsupported"}
              onCheckedChange={toggleNotif}
              aria-label="Browser notification"
              className={SWITCH}
            />
          </SettingsRow>
        </SettingsRows>
      </SettingsSection>
    </>
  );
};
