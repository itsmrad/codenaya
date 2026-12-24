import { useEffect, useState, useSyncExternalStore } from "react";

import { useUpdateFile } from "@/features/projects/hooks/use-files";

import type { Id } from "../../../../convex/_generated/dataModel";
import { EditorSession } from "../editor-session";

/** The file's draft from `sessions`, started if there is none, and kept up with the saved file. */
export const useEditorSession = (
  file: { _id: Id<"files">; content?: string },
  sessions: Map<Id<"files">, EditorSession>,
) => {
  const updateFile = useUpdateFile();
  const [session] = useState(() => {
    let draft = sessions.get(file._id);
    if (!draft) {
      draft = new EditorSession(file.content ?? "", (content, expectedContent) =>
        updateFile({ id: file._id, content, expectedContent }));
      sessions.set(file._id, draft);
    }
    return draft;
  });
  const state = useSyncExternalStore(session.subscribe, session.getSnapshot, session.getSnapshot);
  useEffect(() => { session.receive(file.content ?? ""); }, [session, file.content]);
  return { session, state };
};
