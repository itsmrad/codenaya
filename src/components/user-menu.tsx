"use client";

import { UserButton } from "@clerk/nextjs";
import { useQuery } from "convex/react";
import { BotIcon, MessageSquareWarningIcon, SettingsIcon, ShieldIcon } from "lucide-react";
import { useRef, useState, useSyncExternalStore } from "react";

import { ReportProblemDialog } from "@/features/feedback/components/report-problem-dialog";
import { ACCOUNT_SETTINGS_URL, SETTINGS_URL } from "@/features/settings/nav";

import { api } from "../../convex/_generated/api";

interface UserMenuProps {
  /** Tailwind size class for the avatar, e.g. `size-7`. */
  avatarClassName: string;
}

const noopSubscribe = () => () => {};

/**
 * Clerk's user button with a link to the app's settings page. Clerk's own
 * "Manage account" is hidden because Settings > Account embeds the same
 * profile; any profile link Clerk still renders navigates there too.
 */
export const UserMenu = ({ avatarClassName }: UserMenuProps) => {
  // Clerk's button renders differently on the server, so it waits until React has hydrated.
  const hydrating = useSyncExternalStore(noopSubscribe, () => false, () => true);
  // Cosmetic only: /admin and every admin function check on the server.
  const isAdmin = useQuery(api.admin.isAdmin);
  // No entry point without a page behind it.
  const botsPage = useQuery(api.botViews.pageState);
  // Outside the button: its popover unmounts when it closes.
  const [reporting, setReporting] = useState(false);
  const menu = useRef<HTMLSpanElement>(null);

  return (
    <>
      <span ref={menu} className="contents">
        {!hydrating && (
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
              {botsPage && <UserButton.Link label="Bots" labelIcon={<BotIcon className="size-4" />} href="/bots" />}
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
              <UserButton.Action
                label="Report a problem"
                labelIcon={<MessageSquareWarningIcon className="size-4" />}
                onClick={() => setReporting(true)}
              />
            </UserButton.MenuItems>
          </UserButton>
        )}
      </span>
      <ReportProblemDialog
        open={reporting}
        onOpenChange={setReporting}
        returnFocus={() => menu.current?.querySelector("button")?.focus()}
      />
    </>
  );
};
