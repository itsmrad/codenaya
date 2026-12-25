"use client";

import { useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useAuth } from "@clerk/nextjs";
import { motion, useMotionValueEvent, useScroll, useTransform } from "motion/react";
import { Menu } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { SIGN_IN_URL, SIGN_UP_URL } from "@/features/auth/constants";
import { CodenayaLogo } from "@/components/codenaya-logo";
import { GITHUB_REPO_URL } from "@/lib/site";
import { cn } from "@/lib/utils";

import { UserMenu } from "./user-menu";

const NAV_LINKS = [
  { href: "/showcase", label: "Showcase" },
  { href: "/pricing", label: "Pricing" },
  { href: "/docs", label: "Docs" },
] as const;

/** A link is active on its own page and on any page below it (`/showcase/[id]`). */
const isActive = (pathname: string, href: string) =>
  pathname === href || pathname.startsWith(`${href}/`);

/** Plain ink links; a line draws itself under the one you point at. */
const navLink =
  "flex items-center gap-2 rounded-sm bg-[linear-gradient(currentColor,currentColor)] bg-[length:0_2px] bg-[position:0_88%] bg-no-repeat py-1.5 text-base font-medium text-foreground outline-none transition-[background-size] duration-200 ease-out hover:bg-[length:100%_2px] focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-4 focus-visible:ring-offset-transparent motion-reduce:transition-none";
const navButton = "h-10 rounded-sm px-4 text-base font-medium";

/** The current section is marked with the accent: a 6px dot, as status is elsewhere. */
const ActiveDot = () => <span aria-hidden className="inline-block size-1.5 shrink-0 rounded-full bg-brand" />;

const Brand = () => (
  <Link
    href="/"
    className="flex items-center gap-2.5 rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring"
  >
    <CodenayaLogo size={26} />
    <span className="text-[21px] font-semibold tracking-[-0.02em] text-foreground">codenaya</span>
  </Link>
);

/**
 * The one header for every public page: Showcase, Pricing, Docs, plus auth
 * actions. `themeToggle` is the landing page's own theme switch.
 * `menuClassName` carries the landing theme into the phone menu, which is
 * portaled outside the page's themed wrapper. `overScene` lays the bar on the
 * landing hero's sky until the page scrolls.
 */
export const MarketingNavbar = ({
  themeToggle,
  menuClassName,
  overScene = false,
}: {
  themeToggle?: ReactNode;
  menuClassName?: string;
  overScene?: boolean;
}) => {
  const pathname = usePathname();
  const { isSignedIn } = useAuth();
  const { scrollY, scrollYProgress } = useScroll();
  // Hidden at the top, so a page too short to scroll never shows a full line.
  const progressOpacity = useTransform(scrollY, [0, 1], [0, 1]);
  const [scrolled, setScrolled] = useState(false);
  useMotionValueEvent(scrollY, "change", (y) => setScrolled(y > 8));
  const onSky = overScene && !scrolled;
  // Only signed-out visitors get the scene, so its links need not wait for Clerk.
  const signedOut = isSignedIn === false || (overScene && isSignedIn === undefined);

  return (
    <header
      className={cn(
        "top-0 z-50 border-b",
        overScene ? "fixed inset-x-0 transition-[padding,background-color] duration-200 motion-reduce:transition-none" : "sticky",
        onSky
          ? "border-transparent pt-1 [--ring:var(--foreground)] min-[701px]:pt-3 dark:[--primary-foreground:#0b1220] dark:[--primary:#ffd83d]"
          : "border-border bg-background/95 backdrop-blur-xl backdrop-saturate-150",
      )}
    >
      {/* A hairline under the bar that fills as the page scrolls. */}
      <motion.div
        aria-hidden
        style={{ scaleX: scrollYProgress, opacity: progressOpacity }}
        className="absolute inset-x-0 -bottom-px h-px origin-left bg-brand"
      />
      {/* The side padding is the headline's left edge in the landing hero (hero.css). */}
      <nav
        aria-label="Main"
        className="flex h-14 items-center gap-2 px-[18px] min-[360px]:gap-6 min-[701px]:px-[3.5vw] lg:gap-[30px] min-[1181px]:px-[3.61vw] [@media(min-width:1181px)_and_(min-aspect-ratio:5/3)]:px-[3.25vw]"
      >
        <Brand />

        <ul className="hidden items-center gap-6 md:flex lg:ml-3.5 lg:gap-[30px]">
          {NAV_LINKS.map(({ href, label }) => {
            const active = isActive(pathname, href);
            return (
              <li key={href}>
                <Link href={href} aria-current={active ? "page" : undefined} className={navLink}>
                  {active && <ActiveDot />}
                  {label}
                </Link>
              </li>
            );
          })}
        </ul>

        <div className="ml-auto hidden items-center gap-6 md:flex lg:gap-[30px]">
          {themeToggle && <div className="-mr-2">{themeToggle}</div>}
          <a href={GITHUB_REPO_URL} target="_blank" rel="noopener noreferrer" className={navLink}>
            GitHub
          </a>
          {isSignedIn === true && (
            <>
              <Button asChild className={navButton}>
                <Link href="/">Dashboard</Link>
              </Button>
              <UserMenu avatarClassName="size-7" />
            </>
          )}
          {signedOut && (
            <>
              <Link href={SIGN_IN_URL} className={navLink}>
                Sign in
              </Link>
              <Button asChild className={navButton}>
                <Link href={SIGN_UP_URL}>Sign up</Link>
              </Button>
            </>
          )}
        </div>

        <div className="-mr-2 ml-auto flex items-center gap-1 md:hidden">
          {isSignedIn === true && <UserMenu avatarClassName="size-7" />}
          {signedOut && (
            <Button asChild className={navButton}>
              <Link href={SIGN_UP_URL}>Sign up</Link>
            </Button>
          )}
          {/* After the account's button, which comes late, once Clerk has answered: it must not push the switch aside. */}
          {themeToggle}
          <Sheet>
            <SheetTrigger asChild>
              <Button variant="ghost" size="icon" aria-label="Toggle menu" className="rounded-md">
                <Menu className="size-5" strokeWidth={1.5} />
              </Button>
            </SheetTrigger>
            <SheetContent side="right" className={cn("w-full gap-0 text-foreground shadow-none sm:max-w-sm", menuClassName)}>
              <SheetHeader className="h-14 flex-row items-center px-5 py-0">
                <SheetTitle className="sr-only">Menu</SheetTitle>
                <SheetDescription className="sr-only">Site navigation</SheetDescription>
                <Brand />
              </SheetHeader>

              <p className="px-5 pt-8 pb-3 text-xs text-muted-foreground">
                Navigate
              </p>
              <ul className="flex flex-col border-t border-border mx-5">
                {NAV_LINKS.map(({ href, label }, index) => {
                  const active = isActive(pathname, href);
                  return (
                    <li key={href} className="border-b border-border">
                      <SheetClose asChild>
                        <Link
                          href={href}
                          aria-current={active ? "page" : undefined}
                          className={cn(
                            "flex items-baseline gap-4 py-4 text-3xl font-semibold tracking-[-0.03em] transition-colors duration-150 outline-none focus-visible:text-foreground",
                            active ? "text-foreground" : "text-muted-foreground hover:text-foreground",
                          )}
                        >
                          <span aria-hidden className="w-5 font-mono text-[11px] font-normal tracking-normal tabular-nums text-muted-foreground">
                            {String(index + 1).padStart(2, "0")}
                          </span>
                          {label}
                          {active && (
                            <span className="ml-auto self-center">
                              <ActiveDot />
                            </span>
                          )}
                        </Link>
                      </SheetClose>
                    </li>
                  );
                })}
              </ul>

              <div className="mt-auto flex flex-col gap-2 p-5">
                {isSignedIn === true && (
                  <SheetClose asChild>
                    <Button asChild className={cn(navButton, "h-11 w-full text-base")}>
                      <Link href="/">Dashboard</Link>
                    </Button>
                  </SheetClose>
                )}
                {signedOut && (
                  <>
                    <SheetClose asChild>
                      <Button asChild variant="outline" className="h-11 w-full rounded-md text-base">
                        <Link href={SIGN_IN_URL}>Sign in</Link>
                      </Button>
                    </SheetClose>
                    <SheetClose asChild>
                      <Button asChild className={cn(navButton, "h-11 w-full text-base")}>
                        <Link href={SIGN_UP_URL}>Sign up</Link>
                      </Button>
                    </SheetClose>
                  </>
                )}
              </div>
            </SheetContent>
          </Sheet>
        </div>
      </nav>
    </header>
  );
};
