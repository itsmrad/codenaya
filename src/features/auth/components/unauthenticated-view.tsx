"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

import { SignInButton, SignOutButton, useAuth } from "@clerk/nextjs";
import { Button } from "@/components/ui/button";
import { CodenayaLogo } from "@/components/codenaya-logo";

import { AuthScene } from "./auth-scene";

export const UnauthenticatedView = () => {
  // Return the user to the page they tried to open once they sign in.
  const pathname = usePathname();
  // Signed in with Clerk but Convex rejected the token: signing in again
  // won't help, so offer a retry or a fresh session instead.
  const { isSignedIn } = useAuth();

  return (
    <div className="relative text-foreground">
      <Link
        href="/"
        className="absolute top-[26px] left-[18px] z-10 flex items-center gap-2.5 rounded-md text-[21px] font-semibold tracking-[-0.02em] outline-none focus-visible:ring-2 focus-visible:ring-foreground min-[701px]:left-[3.6vw]"
      >
        <CodenayaLogo size={26} decorative />
        codenaya
      </Link>
      <AuthScene
        words={<h1>{isSignedIn ? "We couldn't verify your session" : "Your apps are where you left them"}</h1>}
      >
        <div className="auth-ask">
          <p className="mb-5 text-lg leading-snug text-balance">
            {isSignedIn
              ? "Your sign-in didn't reach the server. Try again, or sign out and back in."
              : "Sign in to open this page."}
          </p>
          {isSignedIn ? (
            <div className="flex gap-2">
              <Button size="lg" onClick={() => window.location.reload()}>Try again</Button>
              <SignOutButton redirectUrl={pathname}>
                <Button size="lg" variant="outline">Sign out</Button>
              </SignOutButton>
            </div>
          ) : (
            <SignInButton
              mode="modal"
              forceRedirectUrl={pathname}
              signUpForceRedirectUrl={pathname}
            >
              <Button size="lg" className="w-full">Sign in</Button>
            </SignInButton>
          )}
        </div>
      </AuthScene>
    </div>
  );
};
