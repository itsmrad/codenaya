import { convex } from "@/lib/convex-client";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { readFilesAtOneMoment } from "../utils/read-all-files";

/**
 * The files that may go to GitHub or a host, with their text and as they were
 * at one moment, whatever the project's size.
 */
export const readTransferFiles = (args: { internalKey: string; projectId: Id<"projects">; withFolderRepo?: boolean }) =>
  readFilesAtOneMoment(
    () => convex.query(api.files.getTransferFiles, args),
    (cursor) => convex.query(api.files.getTransferFilesPart, { ...args, cursor }),
  );
