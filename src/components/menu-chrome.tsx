import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

/** The popup look shared by the dashboard's menus (Help, Templates, models, sort). */
export const MENU_CONTENT =
  "min-w-52 overflow-hidden rounded-md p-0 shadow-float";

export const MENU_ITEM = "gap-2.5 rounded-sm px-2.5 py-2 text-[13px] focus:bg-accent";

export const MenuHeader = ({ children, className }: { children: ReactNode; className?: string }) => (
  <div
    className={cn(
      "flex h-8 items-center border-b border-border px-3 text-xs text-muted-foreground",
      className,
    )}
  >
    {children}
  </div>
);
