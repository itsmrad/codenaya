"use client";

import { UserButton } from "@clerk/nextjs";
import { useQuery } from "convex/react";
import { BotIcon, SettingsIcon, ShieldIcon } from "lucide-react";

import { ACCOUNT_SETTINGS_URL, SETTINGS_URL } from "@/features/settings/nav";

import { api } from "../../convex/_generated/api";

interface UserMenuProps {
  /** Tailwind size class for the avatar, e.g. `size-7`. */
  avatarClassName: string;
}

/**
 * Clerk's user button with a link to the app's settings page. Clerk's own
 * "Manage account" is hidden because Settings > Account embeds the same
 * profile; any profile link Clerk still renders navigates there too.
 */
export const UserMenu = ({ avatarClassName }: UserMenuProps) => {
  // Cosmetic only: /admin and every admin function check on the server.
  const isAdmin = useQuery(api.admin.isAdmin);
  // No entry point while the deployment has bots switched off.
  const botsOn = useQuery(api.botViews.enabled);

  return (
    <UserButton
      userProfileMode="navigation"
      userProfileUrl={ACCOUNT_SETTINGS_URL}
      appearance={{
        elements: {
          avatarBox: avatarClassName,
          // An object, not a Tailwind class: Clerk's own styles outrank `hidden`.
          userButtonPopoverActionButton__manageAccount: { display: "none" },
        },
      }}
    >
      <UserButton.MenuItems>
        {botsOn === true && <UserButton.Link label="Bots" labelIcon={<BotIcon className="size-4" />} href="/bots" />}
        <UserButton.Link
          label="Settings"
          labelIcon={<SettingsIcon className="size-4" />}
          href={SETTINGS_URL}
        />
        {isAdmin && (
          <UserButton.Link
            label="Admin"
            labelIcon={<ShieldIcon className="size-4" />}
            href="/admin"
          />
        )}
      </UserButton.MenuItems>
    </UserButton>
  );
};
