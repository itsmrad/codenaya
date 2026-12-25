import { useMemo } from "react";
import { useMutation, useQueries, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";

import { getAppError } from "@/lib/convex-error";

import { Id } from "../../../../convex/_generated/dataModel";
import { api } from "../../../../convex/_generated/api";

// Sort: folders first, then files, alphabetically within each group
const sortFiles = <T extends { type: "file" | "folder"; name: string }>(
  files: T[]
): T[] => {
  return [...files].sort((a, b) => {
    if (a.type === "folder" && b.type === "file") return -1;
    if (a.type === "file" && b.type === "folder") return 1;
    return a.name.localeCompare(b.name);
  });
};

/** Optimistic rows use `crypto.randomUUID()`; Convex ids never contain "-" (#266). */
export const isOptimisticFileId = (id: string | null | undefined): boolean => {
  return typeof id === "string" && id.includes("-");
};

// Project-wide file reads re-read every file on each write, and an import
// writes thousands, so they load once the import is done (#411).
const useImportDone = (projectId: Id<"projects"> | null) => {
  const project = useQuery(api.projects.getById, projectId ? { id: projectId } : "skip");
  return project != null && project.importStatus !== "importing";
};

export const useFiles = (projectId: Id<"projects"> | null) => {
  const ready = useImportDone(projectId);
  return useQuery(api.files.getFiles, projectId && ready ? { projectId } : "skip");
};

/**
 * The files with their text, for the preview, or why they can't be read: a
 * string, for a project with too much text. `useFiles` is metadata only (#412).
 */
export const useFilesWithContent = (projectId: Id<"projects"> | null) => {
  const ready = useImportDone(projectId);
  // `useQueries` hands back a failure instead of throwing it into the page's error boundary.
  const queries = useMemo(
    (): Parameters<typeof useQueries>[0] =>
      projectId && ready ? { files: { query: api.files.getFilesWithUrls, args: { projectId } } } : {},
    [projectId, ready],
  );
  const { files } = useQueries(queries) as { files?: FunctionReturnType<typeof api.files.getFilesWithUrls> | Error };
  if (!(files instanceof Error)) return files;
  const refused = getAppError(files);
  if (refused?.code !== "LIMIT_EXCEEDED") throw files;
  return refused.message;
};

export const useFile = (fileId: Id<"files"> | null) => {
  const shouldSkip = !fileId || isOptimisticFileId(fileId);
  return useQuery(api.files.getFile, shouldSkip ? "skip" : { id: fileId });
};

export const useFilePath = (fileId: Id<"files"> | null) => {
  const shouldSkip = !fileId || isOptimisticFileId(fileId);
  return useQuery(api.files.getFilePath, shouldSkip ? "skip" : { id: fileId });
};

export const useUpdateFile = () => {
  return useMutation(api.files.updateFile);
};
 
export const useCreateFile = () => {
  return useMutation(api.files.createFile).withOptimisticUpdate(
    (localStore, args) => {
      const existingFiles = localStore.getQuery(api.files.getFolderContents, {
        projectId: args.projectId,
        parentId: args.parentId,
      });

      if (existingFiles !== undefined) {
        // eslint-disable-next-line react-hooks/purity -- optimistic update callback runs on mutation, not render
        const now = Date.now();
        const newFile = {
          _id: crypto.randomUUID() as Id<"files">,
          _creationTime: now,
          projectId: args.projectId,
          parentId: args.parentId,
          name: args.name,
          content: args.content,
          type: "file" as const,
          updatedAt: now,
        };

        localStore.setQuery(
          api.files.getFolderContents,
          { projectId: args.projectId, parentId: args.parentId },
          sortFiles([...existingFiles, newFile])
        );
      }
    }
  );
};

export const useCreateFolder = () => {
  return useMutation(api.files.createFolder).withOptimisticUpdate(
    (localStore, args) => {
      const existingFiles = localStore.getQuery(api.files.getFolderContents, {
        projectId: args.projectId,
        parentId: args.parentId,
      });

      if (existingFiles !== undefined) {
        // eslint-disable-next-line react-hooks/purity -- optimistic update callback runs on mutation, not render
        const now = Date.now();
        const newFolder = {
          _id: crypto.randomUUID() as Id<"files">,
          _creationTime: now,
          projectId: args.projectId,
          parentId: args.parentId,
          name: args.name,
          type: "folder" as const,
          updatedAt: now,
        };

        localStore.setQuery(
          api.files.getFolderContents,
          { projectId: args.projectId, parentId: args.parentId },
          sortFiles([...existingFiles, newFolder])
        );
      }
    }
  );
};

export const useRenameFile = ({
  projectId,
  parentId,
}: {
  projectId: Id<"projects">;
  parentId?: Id<"files">;
}) => {
  return useMutation(api.files.renameFile).withOptimisticUpdate(
    (localStore, args) => {
      const existingFiles = localStore.getQuery(api.files.getFolderContents, {
        projectId,
        parentId,
      });

      if (existingFiles !== undefined) {
        const updatedFiles = existingFiles.map((file) =>
          file._id === args.id ? { ...file, name: args.newName } : file
        );

        localStore.setQuery(
          api.files.getFolderContents,
          { projectId, parentId },
          sortFiles(updatedFiles)
        );
      }
    }
  )
};

export const useDeleteFile = ({
  projectId,
  parentId,
}: {
  projectId: Id<"projects">;
  parentId?: Id<"files">;
}) => {
  return useMutation(api.checkpoints.deleteFileWithUndo).withOptimisticUpdate(
    (localStore, args) => {
      const existingFiles = localStore.getQuery(api.files.getFolderContents, {
        projectId,
        parentId,
      });

      if (existingFiles !== undefined) {
        localStore.setQuery(
          api.files.getFolderContents,
          { projectId, parentId },
          existingFiles.filter((file) => file._id !== args.id)
        );
      }
    }
  );
};

export const useFolderContents = ({
  projectId,
  parentId,
  enabled = true,
}: {
  projectId: Id<"projects">;
  parentId?: Id<"files">;
  enabled?: boolean;
}) => {
  return useQuery(
    api.files.getFolderContents,
    enabled ? { projectId, parentId } : "skip",
  );
};
