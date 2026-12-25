"use client";

import { linkedProviderId } from "../links";
import { IntegrationsDialogBody } from "./integrations-dialog";
import { Id } from "../../../../convex/_generated/dataModel";

interface ProjectIntegrationsBodyProps {
  open: boolean;
  projectId: Id<"projects">;
  /** As asked for by a button or the URL; an unknown one opens the plain catalog. */
  requestedId: string | null | undefined;
}

/** Everything in the project's dialog that needs the catalog, in a chunk of its own. */
export const ProjectIntegrationsBody = ({ open, projectId, requestedId }: ProjectIntegrationsBodyProps) => (
  <IntegrationsDialogBody open={open} projectId={projectId} initialProviderId={linkedProviderId(requestedId)} />
);
