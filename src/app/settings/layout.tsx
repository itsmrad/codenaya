import { auth } from "@clerk/nextjs/server";
import { Suspense } from "react";

import { AppNavbar } from "@/components/app-navbar";
import { AuthLoadingView } from "@/features/auth/components/auth-loading-view";
import { ConvexAuthBoundary } from "@/features/auth/components/convex-auth-boundary";
import { SettingsFrame } from "@/features/settings/components/settings-frame";

// Every settings page waits on the session (`auth.protect()` below), so
// navigations into them block by design. Opting out here and on each page
// keeps the dev-only instant-navigation validator from logging an error on
// every visit (it validates each page segment separately).
export const instant = false;

const SettingsContent = async ({ children }: { children: React.ReactNode }) => {
  // Signed-out visitors are redirected to /sign-in and returned here after.
  await auth.protect();

  return (
    <ConvexAuthBoundary>
      <SettingsFrame>{children}</SettingsFrame>
    </ConvexAuthBoundary>
  );
};

const SettingsLayout = ({ children }: { children: React.ReactNode }) => {
  return (
    <div className="min-h-screen flex flex-col overflow-x-clip bg-background">
      <AppNavbar plain />
      <Suspense fallback={<AuthLoadingView />}>
        <SettingsContent>{children}</SettingsContent>
      </Suspense>
    </div>
  );
};

export default SettingsLayout;
