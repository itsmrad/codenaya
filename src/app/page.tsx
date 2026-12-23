import { auth } from "@clerk/nextjs/server";

import { AppNavbar } from "@/components/app-navbar";
import { LandingPage } from "@/components/landing/landing-page";
import { ConvexAuthBoundary } from "@/features/auth/components/convex-auth-boundary";
import { PlanLimitsProvider } from "@/features/billing/components/plan-limits";
import { billingRolloutEnabled } from "@/features/billing/server/dodo-config";
import { ProjectsView } from "@/features/projects/components/projects-view";
import { parseGithubRepo } from "@/features/projects/utils/github-repo";

// Wait for the session instead of streaming under <Suspense>: streamed HTML stays
// hidden behind the fallback until JS runs, so visitors would see a spinner first.
export const instant = false;

type HomeProps = {
  searchParams: Promise<{ import?: string | string[] }>;
};

const Home = async ({ searchParams }: HomeProps) => {
  const { userId } = await auth();

  if (!userId) {
    return <LandingPage />;
  }

  // Set by /import for an "Open in Codenaya" link (#231).
  const { import: repo } = await searchParams;

  return (
    <ConvexAuthBoundary>
      {/* The page itself scrolls, like the public pages, under a sticky navbar. */}
      <div className="flex min-h-screen flex-col">
        <AppNavbar framed />
        <PlanLimitsProvider restrictFree={billingRolloutEnabled()}>
          <ProjectsView linkedRepo={typeof repo === "string" ? parseGithubRepo(repo) : null} />
        </PlanLimitsProvider>
      </div>
    </ConvexAuthBoundary>
  );
};

export default Home;
