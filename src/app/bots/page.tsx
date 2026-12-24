import { auth } from "@clerk/nextjs/server";
import type { Metadata } from "next";
import { Suspense } from "react";

import { AppNavbar } from "@/components/app-navbar";
import { LabelBar } from "@/components/landing/section-header";
import { AuthLoadingView } from "@/features/auth/components/auth-loading-view";
import { ConvexAuthBoundary } from "@/features/auth/components/convex-auth-boundary";
import { BotsView } from "@/features/bots/components/bots-view";

export const metadata: Metadata = { title: "Bots" };

// Blocks on the session, as the settings pages do.
export const instant = false;

const BotsContent = async () => {
  await auth.protect();

  return (
    <ConvexAuthBoundary>
      {/* The dashboard's grid: one framed column. */}
      <main className="mx-auto w-full max-w-[1200px] flex-1 border-x border-border">
        <LabelBar label="Account" />
        <BotsView />
      </main>
    </ConvexAuthBoundary>
  );
};

const BotsPage = () => (
  <div className="flex min-h-screen flex-col overflow-x-clip bg-background">
    <AppNavbar framed />
    <Suspense fallback={<AuthLoadingView />}>
      <BotsContent />
    </Suspense>
  </div>
);

export default BotsPage;
