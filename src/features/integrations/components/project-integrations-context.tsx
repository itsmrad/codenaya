"use client";

import React from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";

import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";

import { useUserConnections } from "../hooks/use-integrations";
import { PROJECT_INTEGRATIONS_PARAM } from "../project-integrations-param";
import { IntegrationsDialogFrame } from "./integrations-dialog-frame";
import type { ProjectIntegrationsBody } from "./project-integrations-body";
import { Id } from "../../../../convex/_generated/dataModel";

interface ProjectIntegrationsContextValue {
  /** Opens the dialog, on that provider when one is given. */
  openIntegrations: (providerId?: string) => void;
}

const ProjectIntegrationsContext =
  React.createContext<ProjectIntegrationsContextValue | null>(null);

export const ProjectIntegrationsProvider = ({
  children,
  projectId,
}: {
  children: React.ReactNode;
  projectId: Id<"projects">;
}) => {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  // `?integrations=<providerId>` (see integrationLink) opens the dialog too.
  const linked = searchParams.get(PROJECT_INTEGRATIONS_PARAM);
  const [requested, setRequested] = React.useState<{ providerId?: string } | null>(null);
  const value = React.useMemo(
    () => ({ openIntegrations: (providerId?: string) => setRequested({ providerId }) }),
    [],
  );

  const open = requested !== null || linked !== null;

  // The contents bring the whole catalog, so they are fetched the first time the dialog opens.
  const [contents, setContents] = React.useState<{ Body: typeof ProjectIntegrationsBody } | "failed" | null>(null);
  React.useEffect(() => {
    if (!open || contents) return;
    import("./project-integrations-body").then(
      ({ ProjectIntegrationsBody: Body }) => setContents({ Body }),
      () => setContents("failed"),
    );
  }, [open, contents]);
  // Kept at hand, so that the list does not push the catalog down after the dialog has opened.
  useUserConnections();

  const onOpenChange = (next: boolean) => {
    if (next) return;
    setRequested(null);
    if (contents === "failed") setContents(null);
    if (linked === null) return;
    // Drop the param so closing sticks and a reload doesn't reopen it.
    const params = new URLSearchParams(searchParams);
    params.delete(PROJECT_INTEGRATIONS_PARAM);
    const query = params.toString();
    router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
  };

  return (
    <ProjectIntegrationsContext.Provider value={value}>
      <IntegrationsDialogFrame open={open} onOpenChange={onOpenChange} inProject>
        {contents === null ? (
          // As tall as the catalog, so the dialog keeps its size when that arrives.
          <p role="status" className="flex h-[85dvh] min-h-0 items-center justify-center gap-2 text-sm text-muted-foreground">
            <Spinner className="size-4" /> Loading integrations...
          </p>
        ) : contents === "failed" ? (
          <div role="alert" className="flex h-[85dvh] min-h-0 flex-col items-center justify-center gap-4 text-center text-sm text-muted-foreground">
            <p>Couldn&apos;t load the integrations. Check your connection, or reload the page if this keeps happening.</p>
            <Button type="button" size="sm" onClick={() => setContents(null)}>Try again</Button>
          </div>
        ) : (
          <contents.Body open={open} projectId={projectId} requestedId={requested ? requested.providerId : linked} />
        )}
      </IntegrationsDialogFrame>
      {children}
    </ProjectIntegrationsContext.Provider>
  );
};

export const useProjectIntegrations = (): ProjectIntegrationsContextValue => {
  const context = React.useContext(ProjectIntegrationsContext);
  if (!context) {
    throw new Error(
      "useProjectIntegrations must be used inside ProjectIntegrationsProvider",
    );
  }
  return context;
};
