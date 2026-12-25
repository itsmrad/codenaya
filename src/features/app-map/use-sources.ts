import { useEffect, useRef, useState } from "react";
import { useConvex } from "convex/react";

import { getAppError } from "@/lib/convex-error";

import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";

/** `null` while the first read is on its way; `lines: false` when the texts could not be read. */
export type Sources = { files: { id: string; content: string }[]; lines: true } | { files: []; lines: false; tooLarge: boolean } | null;

/**
 * The text of the project's files, read when the Map is shown and once more
 * when a run ends. Not a subscription: that would send every file again on each
 * write of a run. Between two reads the last one stays.
 */
export const useSources = (projectId: Id<"projects">, visible: boolean, running: boolean | undefined): Sources => {
  const convex = useConvex();
  const [sources, setSources] = useState<Sources>(null);
  const hasRead = useRef(false);
  useEffect(() => {
    if (!visible || running === undefined || (running && hasRead.current)) return;
    let stale = false;
    convex.query(api.files.getFilesWithUrls, { projectId }).then(
      (files) => {
        if (stale) return;
        hasRead.current = true;
        setSources({ lines: true, files: files.flatMap(({ _id, content }) => (content === undefined ? [] : [{ id: _id, content }])) });
      },
      (error: unknown) => {
        if (stale) return;
        hasRead.current = true;
        setSources({ lines: false, files: [], tooLarge: getAppError(error)?.code === "LIMIT_EXCEEDED" });
      },
    );
    return () => {
      stale = true;
    };
  }, [convex, projectId, visible, running]);
  return sources;
};
