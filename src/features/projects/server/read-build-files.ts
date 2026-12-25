import { convex } from "@/lib/convex-client";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { readAllFiles } from "../utils/read-all-files";

/** The files a build in a sandbox may have, with their text and without secret files, whatever the project's size. */
export const readBuildFiles = (internalKey: string, projectId: Id<"projects">) =>
  readAllFiles(
    () => convex.query(api.files.getBuildFiles, { internalKey, projectId }),
    (cursor) => convex.query(api.files.getBuildFilesPart, { internalKey, projectId, cursor }),
  );
