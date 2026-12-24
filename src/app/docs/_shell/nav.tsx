"use client";

import { useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { MenuIcon, SearchIcon } from "lucide-react";

import { useLandingTheme } from "@/components/landing/landing-theme";
import { Kbd, KbdGroup } from "@/components/ui/kbd";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { useIsMac } from "@/lib/hooks/use-is-mac";
import { isCommandPaletteKey } from "@/lib/shortcuts";
import { cn } from "@/lib/utils";

type NavGroup = { title: string; links: { href: string; title: string }[] };

// Loaded, with the text it searches, when search first opens.
const SearchDialog = dynamic(() => import("./search-dialog").then((mod) => mod.SearchDialog), { ssr: false });

const DocsLinks = ({ groups, onNavigate }: { groups: NavGroup[]; onNavigate?: () => void }) => {
  const pathname = usePathname();
  const nav = useRef<HTMLElement>(null);

  // The list is longer than the screen: bring the open page into it, without moving the page itself.
  useEffect(() => {
    const link = nav.current?.querySelector("[aria-current]");
    const box = nav.current?.closest("[role=dialog]") ?? nav.current;
    if (!link || !box) return;
    const { top, bottom } = link.getBoundingClientRect();
    const view = box.getBoundingClientRect();
    if (top < view.top || bottom > view.bottom) box.scrollTop += top - view.top - box.clientHeight / 2;
  }, [pathname]);

  return (
    <nav ref={nav} aria-label="Docs" className="docs-links">
      {groups.map(({ title, links }) => (
        <div key={title}>
          <h2>{title}</h2>
          <ul>
            {links.map((link) => (
              <li key={link.href}>
                <Link
                  href={link.href}
                  onClick={onNavigate}
                  aria-current={pathname === link.href ? "page" : undefined}
                >
                  {link.title}
                </Link>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </nav>
  );
};

/**
 * The search button, twice on the page: in the sidebar and in the phone bar. Only the sidebar's
 * (`shortcut`) listens for Cmd/Ctrl+K, in the capture phase and preventing the default, so the
 * app's command palette (signed in, same keys) ignores it here.
 */
const DocsSearch = ({ shortcut = false, className }: { shortcut?: boolean; className?: string }) => {
  const [open, setOpen] = useState(false);
  const [used, setUsed] = useState(false);
  const isMac = useIsMac();

  useEffect(() => {
    if (!shortcut) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (!isCommandPaletteKey(event, isMac)) return;
      event.preventDefault();
      setUsed(true);
      setOpen((value) => !value);
    };
    window.addEventListener("keydown", onKeyDown, { capture: true });
    return () => window.removeEventListener("keydown", onKeyDown, { capture: true });
  }, [isMac, shortcut]);

  return (
    <>
      <button
        type="button"
        onClick={() => {
          setUsed(true);
          setOpen(true);
        }}
        className={cn("docs-search", className)}
      >
        <SearchIcon aria-hidden className="size-4 shrink-0" />
        <span className="flex-1 text-left">Search docs</span>
        {shortcut && (
          <KbdGroup>
            <Kbd>{isMac ? "⌘" : "Ctrl"}</Kbd>
            <Kbd>K</Kbd>
          </KbdGroup>
        )}
      </button>
      {used && <SearchDialog open={open} onOpenChange={setOpen} />}
    </>
  );
};

export const DocsSidebar = ({ groups }: { groups: NavGroup[] }) => (
  <aside className="docs-sidebar">
    <DocsSearch shortcut />
    <DocsLinks groups={groups} />
  </aside>
);

/** Phones and tablets: the sidebar behind a button that names the open page, and search beside it. */
export const DocsMenuBar = ({ groups }: { groups: NavGroup[] }) => {
  const [open, setOpen] = useState(false);
  const { theme } = useLandingTheme();
  const pathname = usePathname();
  const current = groups.flatMap(({ links }) => links).find(({ href }) => href === pathname);

  return (
    <div className="docs-menu-bar">
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetTrigger className="docs-menu-button">
          <MenuIcon aria-hidden className="size-4 shrink-0" />
          <span className="sr-only">Docs menu, </span>
          <span className="truncate">{current?.title ?? "Docs"}</span>
        </SheetTrigger>
        <SheetContent side="left" className={cn("w-[min(20rem,86vw)] gap-0 overflow-y-auto text-foreground", theme)}>
          <SheetHeader className="h-14 shrink-0 justify-center px-5 py-0">
            <SheetTitle className="text-base">Docs</SheetTitle>
            <SheetDescription className="sr-only">All docs pages</SheetDescription>
          </SheetHeader>
          <div className="px-2 pb-8">
            <DocsLinks groups={groups} onNavigate={() => setOpen(false)} />
          </div>
        </SheetContent>
      </Sheet>
      <DocsSearch className="docs-search-compact" />
    </div>
  );
};
