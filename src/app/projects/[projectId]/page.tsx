import { auth } from "@clerk/nextjs/server";
import { Suspense } from "react";

import { AuthLoadingView } from "@/features/auth/components/auth-loading-view";
import { ConvexAuthBoundary } from "@/features/auth/components/convex-auth-boundary";
import { PlanLimitsProvider } from "@/features/billing/components/plan-limits";
import { billingRolloutEnabled } from "@/features/billing/server/dodo-config";
import { ProjectIdLayout } from "@/features/projects/components/project-id-layout";
import { ProjectIdView } from "@/features/projects/components/project-id-view";

import { Id } from "../../../../convex/_generated/dataModel";

type ProjectIdPageProps = {
  params: Promise<{ projectId: string }>;
};

const ProjectContent = async ({
  params,
}: ProjectIdPageProps) => {
  // Signed-out visitors are redirected to /sign-in and returned here after.
  const [{ projectId }] = await Promise.all([params, auth.protect()]);

  const typedProjectId = projectId as Id<"projects">;

  return (
    <ConvexAuthBoundary>
      <PlanLimitsProvider restrictFree={billingRolloutEnabled()}>
        <ProjectIdLayout projectId={typedProjectId}>
          <ProjectIdView projectId={typedProjectId} />
        </ProjectIdLayout>
      </PlanLimitsProvider>
    </ConvexAuthBoundary>
  );
};

const ProjectIdPage = (props: ProjectIdPageProps) => {
  return (
    <Suspense fallback={<AuthLoadingView />}>
      <ProjectContent {...props} />
    </Suspense>
  );
};

export default ProjectIdPage;
