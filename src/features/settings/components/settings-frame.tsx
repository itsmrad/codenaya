"use client";

import type { ReactNode } from "react";

import { DASHBOARD_COLUMN } from "@/components/app-navbar";
import { SectionNav } from "@/components/section-nav";
import { cn } from "@/lib/utils";

import { SETTINGS_NAV } from "../nav";

/**
 * The dashboard's column and grid: the menu under its headline, the page from its second column.
 * Client side, since the column and the nav items come from client files.
 */
export const SettingsFrame = ({ children }: { children: ReactNode }) => (
  <div className={cn(DASHBOARD_COLUMN, "grid flex-1 grid-cols-1 content-start gap-x-6 pb-20 lg:grid-cols-3 xl:grid-cols-4")}>
    <aside className="min-w-0 pt-2 lg:pt-10">
      <div className="lg:sticky lg:top-24">
        <SectionNav label="Settings" items={SETTINGS_NAV} />
      </div>
    </aside>
    <main
      className={cn(
        "min-w-0 max-w-[760px] space-y-10 pt-6 sm:pt-8 lg:col-span-2 lg:pt-10 xl:col-span-3",
        // Buttons are at least 44 px high where they are touched.
        "max-lg:[&_[data-slot=button]]:min-h-11",
        // The pages that still have cards: small radius, no shadow.
        "[&_[data-slot=card]]:rounded-md [&_[data-slot=card]]:shadow-none",
      )}
    >
      {children}
    </main>
  </div>
);
