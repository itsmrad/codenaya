"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

import { cn } from "@/lib/utils";

import { ACCOUNT_SETTINGS_URL } from "../nav";

// Clerk's own navbar is hidden on the Account page (#144), so its two pages
// are linked here. Billing is left out on purpose: billing ships on Polar (#105).
const ACCOUNT_TABS = [
  { href: ACCOUNT_SETTINGS_URL, label: "Profile" },
  { href: `${ACCOUNT_SETTINGS_URL}/security`, label: "Security" },
];

export const AccountTabs = () => {
  const pathname = usePathname();

  return (
    <nav aria-label="Account" className="flex gap-5">
      {ACCOUNT_TABS.map(({ href, label }) => {
        const active = pathname === href;
        return (
          <Link
            key={href}
            href={href}
            aria-current={active ? "page" : undefined}
            // As the dashboard's tabs: words, the current one in ink.
            className={cn(
              "flex items-center rounded-lg text-base font-semibold tracking-[-0.02em] transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring max-lg:min-h-11 sm:text-xl",
              active ? "text-foreground" : "text-muted-foreground hover:text-foreground",
            )}
          >
            {label}
          </Link>
        );
      })}
    </nav>
  );
};
