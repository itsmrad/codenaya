"use client";

import { LandingThemeScript, useLandingTheme } from "@/components/landing/landing-theme";

import { AuthCardLoading, AuthScene } from "./auth-scene";

/** The auth pages while the server still streams them: the same land and card, no words yet. */
export const AuthPageLoading = () => {
  const { theme } = useLandingTheme();
  return (
    <div suppressHydrationWarning className={`${theme} bg-background text-foreground`}>
      <LandingThemeScript />
      <AuthScene>
        <AuthCardLoading />
      </AuthScene>
    </div>
  );
};
