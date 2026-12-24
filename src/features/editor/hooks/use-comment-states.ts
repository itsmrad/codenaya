import { useMemo } from "react";
import { type RequestForQueries, useQueries } from "convex/react";

import { buildPathIndex } from "@/features/conversations/agent-steps";
import { useFiles } from "@/features/projects/hooks/use-files";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { type CommentState, type LineComment, locateComment } from "../line-comments";

/** Each comment with where its lines are in the project's saved files now. */
export const useCommentStates = (projectId: Id<"projects">, comments: LineComment[]) => {
  const files = useFiles(projectId);
  const idOfPath = useMemo(() => {
    const pathOf = buildPathIndex(files ?? []);
    return new Map(files?.filter(({ type }) => type === "file").map(({ _id }) => [pathOf(_id), _id]));
  }, [files]);
  // Memoized: `useQueries` loops on a new request object every render.
  const queries = useMemo(() => {
    const request: RequestForQueries = {};
    for (const { path } of comments) {
      const id = idOfPath.get(path);
      if (id) request[id] = { query: api.files.getFile, args: { id } };
    }
    return request;
  }, [comments, idOfPath]);
  const results: Record<string, { content?: string } | null | undefined | Error> = useQueries(queries);

  return comments.map((comment) => {
    const id = idOfPath.get(comment.path);
    const file = id && results[id];
    const state: CommentState =
      files === undefined || (id && file === undefined)
        ? "loading"
        : file instanceof Error
          ? "unknown"
          : file
            ? (locateComment(comment, file.content ?? "") ?? "changed")
            : "gone";
    return { comment, state };
  });
};
