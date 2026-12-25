"use client";

import { useEffect, useRef } from "react";
import { MotionConfig } from "motion/react";

import { ConvexReactClient } from "convex/react";
import { ClerkProvider, useAuth } from "@clerk/nextjs";
import { shadcn } from "@clerk/ui/themes";
import { ConvexProviderWithClerk } from "convex/react-clerk";

import {
  AFTER_AUTH_URL,
  SIGN_IN_URL,
  SIGN_UP_URL,
} from "@/features/auth/constants";
import { useEnsureCurrentUser } from "@/features/auth/hooks/use-ensure-current-user";
import { clearPendingStartsOnUserChange } from "@/features/auth/utils/clear-pending-starts";
import { clearAllChatDrafts } from "@/features/conversations/store/clear-chat-drafts";
import { clearAllProjectSessions } from "@/features/editor/editor-session";

import { DeviceAlertsKeeper } from "./device-alerts-keeper";
import { SpotlightTracker } from "./spotlight";
import { ThemeProvider } from "./theme-provider";

const convex = new ConvexReactClient(process.env.NEXT_PUBLIC_CONVEX_URL!);

// The shadcn theme reads the app's CSS variables, so Clerk follows light/dark.
// Primary actions use --primary like every other CTA in the app.
const clerkAppearance = {
  theme: shadcn,
  variables: {
    colorPrimary: "var(--primary)",
    colorPrimaryForeground: "var(--primary-foreground)",
    // Clerk fills its fields with this; the theme's --input is our border ink, which looks disabled.
    colorInput: "var(--card)",
    fontFamily: "var(--font-special-gothic)",
  },
  // Clerk also draws links, text buttons and the active nav item in
  // colorPrimary; links keep the sky link colour.
  elements: {
    footerActionLink: { color: "var(--brand-text)" },
    navbarButton: { '&[data-active="true"]': { color: "var(--brand-text)" } },
    profileSectionPrimaryButton: { color: "var(--brand-text)" },
    menuButton__connectedAccounts: { color: "var(--brand-text)" },
    // Clerk forces white on its solid danger buttons; night's --destructive is light.
    button: { '&[data-variant="solid"][data-color="danger"]': { color: "var(--destructive-foreground)" } },
  },
};

// Clerk's own subtitles ("Welcome back! Please sign in to continue") replaced
// with plain, specific lines.
const clerkLocalization = {
  signIn: {
    start: { subtitle: "Use GitHub, Google or your email" },
    emailCode: { subtitle: "We sent you a code" },
  },
  signUp: {
    emailCode: { subtitle: "We sent you a code" },
    start: {
      subtitle: "Start free, or bring your own key",
      subtitleCombined: "Start free, or bring your own key",
    },
  },
  unstable__errors: {
    form_identifier_not_found: "No account with this email. Check it, or sign up below.",
  },
};

const EnsureCurrentUser = () => {
  useEnsureCurrentUser();
  return null;
};

// Retained editor drafts belong to the signed-in user; drop them on sign-out or a user switch (#618).
const ClearDraftsOnSignOut = () => {
  const { userId } = useAuth();
  const previous = useRef(userId);
  useEffect(() => {
    if (userId === undefined) return;
    if (previous.current && previous.current !== userId) {
      clearAllProjectSessions();
      clearAllChatDrafts();
    }
    clearPendingStartsOnUserChange(previous.current, userId);
    previous.current = userId;
  }, [userId]);
  return null;
};

export const Providers = ({ children }: { children: React.ReactNode }) => {
  return (
    <ClerkProvider
      appearance={clerkAppearance}
      localization={clerkLocalization}
      signInUrl={SIGN_IN_URL}
      signUpUrl={SIGN_UP_URL}
      signInFallbackRedirectUrl={AFTER_AUTH_URL}
      signUpFallbackRedirectUrl={AFTER_AUTH_URL}
    >
      <ConvexProviderWithClerk client={convex} useAuth={useAuth}>
        <EnsureCurrentUser />
        <ClearDraftsOnSignOut />
        <DeviceAlertsKeeper />
        <ThemeProvider
          attribute="class"
          defaultTheme="light"
          enableSystem
          disableTransitionOnChange
        >
          <SpotlightTracker />
          <MotionConfig reducedMotion="user">{children}</MotionConfig>
        </ThemeProvider>
      </ConvexProviderWithClerk>
    </ClerkProvider>
  );
};
