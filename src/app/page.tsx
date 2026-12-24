import { auth } from "@clerk/nextjs/server";
import { Suspense } from "react";

import { LandingPage } from "@/components/landing/landing-page";
import { AuthLoadingView } from "@/features/auth/components/auth-loading-view";
import { ConvexAuthBoundary } from "@/features/auth/components/convex-auth-boundary";
import { PlanLimitsProvider } from "@/features/billing/components/plan-limits";
import { billingRolloutEnabled } from "@/features/billing/server/dodo-config";
import { DashboardNavbar } from "@/features/projects/components/dashboard-navbar";
import { ProjectsView } from "@/features/projects/components/projects-view";
import { parseGithubRepo } from "@/features/projects/utils/github-repo";

type HomeProps = {
  searchParams: Promise<{ import?: string | string[] }>;
};

const HomeContent = async ({ searchParams }: HomeProps) => {
  const { userId } = await auth();

  if (!userId) {
    return (
      <>
        <span data-landing hidden />
        <LandingPage />
      </>
    );
  }

  // Set by /import for an "Open in Codenaya" link (#231).
  const { import: repo } = await searchParams;

  return (
    <ConvexAuthBoundary>
      {/* The rest of the screen under the 3.5rem navbar. The page itself scrolls, like the public pages. */}
      <div className="flex min-h-[calc(100vh-3.5rem)] flex-col">
        <PlanLimitsProvider restrictFree={billingRolloutEnabled()}>
          <ProjectsView linkedRepo={typeof repo === "string" ? parseGithubRepo(repo) : null} />
        </PlanLimitsProvider>
      </div>
    </ConvexAuthBoundary>
  );
};

const Home = (props: HomeProps) => {
  return (
    <>
      <DashboardNavbar />
      <Suspense fallback={<AuthLoadingView />}>
        <HomeContent {...props} />
      </Suspense>
    </>
  );
};

export default Home;
