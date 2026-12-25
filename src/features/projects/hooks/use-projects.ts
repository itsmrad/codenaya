/* eslint-disable react-hooks/purity */

import { useMemo } from "react";
import { useMutation, useQueries, useQuery } from "convex/react";

import { api } from "../../../../convex/_generated/api";
import { Id } from "../../../../convex/_generated/dataModel";

export const useProject = (projectId: Id<"projects">) => {
  return useQuery(api.projects.getById, { id: projectId });
};

/** The address of the last picture the agent's check took of the app. A failed query reads as none: `useQueries` doesn't throw it. */
export const useProjectCover = (projectId: Id<"projects">): string | undefined => {
  const queries = useMemo(() => ({ cover: { query: api.projectPictures.cover, args: { projectId } } }), [projectId]);
  const { cover } = useQueries(queries);
  return typeof cover === "string" ? cover : undefined;
};

/** Agent runs not pushed to the linked GitHub repo yet (#343). */
export const useUnpushedRuns = (projectId: Id<"projects">) => {
  return useQuery(api.githubSync.unpushedRuns, { projectId });
};

export const useProjects = () => {
  return useQuery(api.projects.get);
};

export const useArchivedProjects = (enabled: boolean) => {
  return useQuery(api.projects.listArchived, enabled ? {} : "skip");
};

export const useArchiveProject = () => {
  return useMutation(api.projects.archive);
};

export const useUnarchiveProject = () => {
  return useMutation(api.projects.unarchive);
};

export const useRenameProject = () => {
  return useMutation(api.projects.rename).withOptimisticUpdate(
    (localStore, args) => {
      const existingProject = localStore.getQuery(
        api.projects.getById,
        { id: args.id }
      );

      if (existingProject !== undefined  && existingProject !== null) {
        localStore.setQuery(
          api.projects.getById,
          { id: args.id },
          {
            ...existingProject,
            name: args.name,
            updatedAt: Date.now(),
          }
        );
      }

      const existingProjects = localStore.getQuery(api.projects.get);

      if (existingProjects !== undefined) {
        localStore.setQuery(
          api.projects.get,
          {},
          existingProjects.map((project) => {
            return project._id === args.id
              ? { ...project, name: args.name, updatedAt: Date.now() }
              : project
          })
        );
      }
    }
  )
};

export const useUpdateProjectSettings = () => {
  return useMutation(api.projects.updateSettings);
};

export const useUpdateProjectInstructions = () => {
  return useMutation(api.projects.updateInstructions);
};

export const useSetRunCreditLimit = () => {
  return useMutation(api.projects.setRunCreditLimit);
};

export const useUpdateProjectTheme = () => {
  return useMutation(api.projects.updateTheme);
};

/** What the agent asks about first; shown right away. */
export const useSetAskBefore = () => {
  return useMutation(api.projects.setAskBefore).withOptimisticUpdate((localStore, { id, askBefore }) => {
    const project = localStore.getQuery(api.projects.getById, { id });
    if (project) localStore.setQuery(api.projects.getById, { id }, { ...project, askBefore });
  });
};

/** Whether runs prove their points; shown right away. */
export const useSetProof = () => {
  return useMutation(api.projects.setProof).withOptimisticUpdate((localStore, { id, proof }) => {
    const project = localStore.getQuery(api.projects.getById, { id });
    if (project) localStore.setQuery(api.projects.getById, { id }, { ...project, proof: proof || undefined });
  });
};

/** How hard the agent thinks; shown right away. */
export const useSetThinkingEffort = () => {
  return useMutation(api.projects.setThinkingEffort).withOptimisticUpdate((localStore, { id, effort }) => {
    const project = localStore.getQuery(api.projects.getById, { id });
    if (project) localStore.setQuery(api.projects.getById, { id }, { ...project, thinkingEffort: effort });
  });
};

export const useDuplicateProject = () => {
  return useMutation(api.projects.duplicate);
};

/** Activation event (#339); the server keeps only a project's first. */
export const useRecordFirstPreviewShown = () => {
  return useMutation(api.activationEvents.recordFirstPreviewShown);
};

/** Removes the project from the lists right away; the server hides it too. */
export const useRemoveProject = () => {
  return useMutation(api.projects.remove).withOptimisticUpdate(
    (localStore, args) => {
      const existingProjects = localStore.getQuery(api.projects.get);

      if (existingProjects !== undefined) {
        localStore.setQuery(
          api.projects.get,
          {},
          existingProjects.filter((project) => project._id !== args.id)
        );
      }

      for (const { args: queryArgs, value } of localStore.getAllQueries(
        api.projects.getPartial
      )) {
        if (value !== undefined) {
          localStore.setQuery(
            api.projects.getPartial,
            queryArgs,
            value.filter((project) => project._id !== args.id)
          );
        }
      }
    }
  );
};
