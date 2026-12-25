"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import { cn } from "@/lib/utils";

export interface SectionNavItem {
  href: string;
  label: string;
}

/** The exact route, else the one containing the path (Account has subpages). */
const useActiveHref = (items: SectionNavItem[]) => {
  const pathname = usePathname();
  return (
    items.find(({ href }) => pathname === href) ??
    items.find(({ href }) => pathname.startsWith(`${href}/`))
  )?.href;
};

/** A section's pages: a list on desktop, a scrolling row like the dashboard's tabs below `lg`. */
export const SectionNav = ({ label, items }: { label: string; items: SectionNavItem[] }) => {
  const activeHref = useActiveHref(items);
  const tabsRef = useRef<HTMLElement>(null);
  // Which edges have hidden tabs, so the row fades there (#218).
  const [overflow, setOverflow] = useState({ left: false, right: false });

  const updateOverflow = () => {
    const el = tabsRef.current;
    if (!el) return;
    setOverflow({
      left: el.scrollLeft > 0,
      right: el.scrollLeft + el.clientWidth < el.scrollWidth - 1,
    });
  };

  // At 375px the settings tabs overflow, so bring the current one into view (#218).
  useEffect(() => {
    const el = tabsRef.current;
    if (!el) return;
    // Scroll the row only; scrollIntoView could also move the page.
    const active = el.querySelector('[aria-current="page"]');
    if (active) {
      const tab = active.getBoundingClientRect();
      const row = el.getBoundingClientRect();
      el.scrollLeft += tab.left + tab.width / 2 - (row.left + row.width / 2);
    }
    const observer = new ResizeObserver(updateOverflow);
    observer.observe(el);
    return () => observer.disconnect();
  }, [activeHref]);

  return (
    <>
      <nav aria-label={label} className="hidden w-48 shrink-0 lg:block">
        {/* Pulled out by the fill's padding, so the words stand on the column's edge. */}
        <ul className="-ml-3 space-y-0.5">
          {items.map(({ href, label }) => (
            <li key={href}>
              <Link
                href={href}
                aria-current={href === activeHref ? "page" : undefined}
                className={cn(
                  "block rounded-lg px-3 py-2 text-[15px] leading-5 transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  href === activeHref
                    ? "bg-accent font-semibold text-foreground"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {label}
              </Link>
            </li>
          ))}
        </ul>
      </nav>

      {/* Runs to the edges of the screen, so the fade is where the words leave it. */}
      <nav
        ref={tabsRef}
        aria-label={label}
        onScroll={updateOverflow}
        className={cn(
          "-mx-4 flex gap-2 overflow-x-auto px-2.5 [scrollbar-width:none] lg:hidden",
          overflow.left && "mask-l-from-85%",
          overflow.right && "mask-r-from-85%",
        )}
      >
        {items.map(({ href, label }) => (
          <Link
            key={href}
            href={href}
            aria-current={href === activeHref ? "page" : undefined}
            className={cn(
              "flex h-11 shrink-0 items-center rounded-lg px-1.5 text-base font-semibold tracking-[-0.01em] transition-colors outline-none focus-visible:inset-ring-2 focus-visible:inset-ring-ring",
              href === activeHref ? "text-foreground" : "text-muted-foreground hover:text-foreground",
            )}
          >
            {label}
          </Link>
        ))}
      </nav>
    </>
  );
};
